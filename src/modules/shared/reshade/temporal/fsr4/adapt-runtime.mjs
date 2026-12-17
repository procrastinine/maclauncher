// Copyright (c) MacLauncher contributors. MIT license.
// Exact owned boundary: portable shader loading and resource-only preparation.
export function adaptRuntime(original) {
  let value = original;
  const changes = [];
  const replace = (before, after) => {
    if (value.split(before).length !== 2)
      throw Error('FSR4 runtime adaptation changed: ' + before.slice(0, 96));
    value = value.replace(before, after);
    changes.push({before, after});
  };
  replace(
      '    id<MTLResidencySet> residency = nil;',
      '    id residency = nil; // Metal4 resource, used only after availability checks.');
  replace(
      '    bool busy = false;\n    bool retired() const {\n        return !busy || (constants && __atomic_load_n(',
      '    bool busy = false;\n    id<MTLCommandBuffer> completion = nil;\n    bool retired() const {\n        return !busy || (completion && completion.status==MTLCommandBufferStatusError) || (constants && __atomic_load_n(');
  replace(
      '        bool m4=![enc respondsToSelector:@selector(setBuffer:offset:atIndex:)];',
      '        bool m4=![enc respondsToSelector:@selector(setBuffer:offset:atIndex:)];\n        slot->completion=m4?nil:(id<MTLCommandBuffer>)cb;');
  replace(
      '        const bool m4 = ![enc respondsToSelector:@selector(setBuffer:offset:atIndex:)];',
      '        const bool m4 = ![enc respondsToSelector:@selector(setBuffer:offset:atIndex:)];\n        slot->completion=m4?nil:(id<MTLCommandBuffer>)commandBuffer;');
  // Metal 4 barriers run only for Metal 4 command buffers; guard them for the
  // macOS 13 deployment target.
  value = value.replace(/^( *)((?:if \(m4\) )?)\[enc (barrierAfter\w+:[^\n]*\]);$/gm,
      (line, indent, condition, call) => {
        changes.push({before : line});
        return indent + (condition ? 'if(m4) ' : '') + '{if(@available(macOS 26.0,*)) [enc ' + call + ';}';
      });
  if (!changes.some(change => change.before && !change.after))
    throw Error('FSR4 runtime adaptation changed: Metal 4 barriers');
  // Frame slot members only name Metal 4 and macOS 15 protocol types; every
  // message sent to them is still checked where it is sent.
  replace(
      'struct FrameSlot {',
      '#pragma clang diagnostic push\n#pragma clang diagnostic ignored "-Wunguarded-availability-new"\nstruct FrameSlot {');
  // The reduced-grid libraries keep upstream's language and arithmetic where
  // the system provides them.
  for (const [before, after] of [
           ['        compile.mathMode = MTLMathModeFast;', '        if (@available(macOS 15.0,*)) compile.mathMode = MTLMathModeFast;'],
           ['        compile.languageVersion = MTLLanguageVersion4_0;', '        if (@available(macOS 26.0,*)) compile.languageVersion = MTLLanguageVersion4_0;']]) {
    if (!value.includes(before))
      throw Error('FSR4 runtime adaptation changed: ' + before.trim());
    value = value.replaceAll(before, after);
    changes.push({before, after});
  }
  replace(
      'struct View {',
      '#pragma clang diagnostic pop\nstruct View {\n    Session *resourceSession=nullptr;\n    Kernels resourceKind=Kernels::Scalar;');
  // The frame setup up to the session is repeated on the provider preparation
  // lane, where shader libraries and sessions are created. Encoding then takes
  // the prepared session instead of compiling on the render thread.
  const encodeAt = value.indexOf('    bool encode(id commandBuffer');
  const start = value.indexOf(
      '        if (!validate_textures(frame, error)) return fail(error);', encodeAt);
  const sessionAt = value.indexOf('        if (!ensure_helpers(error)) return fail(error);', start);
  const end = value.indexOf(
      '        const bool native_or_portable = kind != Kernels::Reference;', start);
  if (encodeAt < 0 || start < 0 || sessionAt < 0 || end < 0 || !(start < sessionAt && sessionAt < end))
    throw Error('FSR4 preparation boundary changed.');
  const setup = value.slice(start, end);
  // The reduced-grid library and heads are also loaded on the preparation lane.
  for (const anchor of ['    bool ensure_rg_library(std::string &error) {',
                        '    id<MTLBuffer> ensure_rg_heads_table(bool modelLite, bool ultraPerformance, bool allowCompile, std::string &error) {',
                        '    bool ensure_rg_mpp_heads(id<MTLBuffer> stockTable, bool lite) {',
                        '            rgMppHeads = kind==Kernels::Mpp && !rgGeom.ultraPerformance &&\n                mpp_tuning_enabled() && ensure_rg_mpp_heads(rgHeadsTable, options.modelLite);'])
    if (value.split(anchor).length !== 2) throw Error('FSR4 reduced-grid preparation changed.');
  const reducedGridPreparation = `        if (rgGeom.active) {
            if (!session->native.count(13)) return preparation_failure("reduced-grid session lacks native post_cnb (pass 13)");
            if (!ensure_rg_library(error)) return false;
            id<MTLBuffer> rgTable = ensure_rg_heads_table(options.modelLite, rgGeom.ultraPerformance, options.allowCompile, error);
            if (!rgTable) return false;
            if (kind==Kernels::Mpp && !rgGeom.ultraPerformance && mpp_tuning_enabled()) ensure_rg_mpp_heads(rgTable, options.modelLite);
        }
`;
  const prepare = setup.replaceAll('return fail(', 'return preparation_failure(');
  const body =
      `    // Creates resources without encoding commands, consuming frame IDs or
    // advancing input/model history. Called only on the provider preparation lane.
    bool prepare_resources(View &view,const Frame &frame,const Options &requested,bool metal4,std::string &error) {
        error.clear();
        auto preparation_failure=[&](const std::string&why){error=why;return false;};
${prepare}${reducedGridPreparation}
        // Preallocate the upstream bounded slot pool so encoding never creates
        // buffers on the render thread.
        while(view.slots.size()<32) {
            auto slot=std::make_unique<FrameSlot>();
            slot->constants=[device_ newBufferWithLength:FrameSlot::kSize options:MTLResourceStorageModeShared];
            slot->resources.reserve(40);
            if(!slot->constants){error="Cannot allocate FSR4 frame constants";return false;}
            memset(slot->constants.contents,0,FrameSlot::kSize);view.slots.push_back(std::move(slot));
        }
        if(metal4)for(auto &slot:view.slots) {
            if(@available(macOS 26.0,*)) {if(!slot->residency){NSError*e=nil;slot->residency=[device_ newResidencySetWithDescriptor:[MTLResidencySetDescriptor new] error:&e];if(!slot->residency){error=metal_error(e);return false;}}}
        }
        view.resourceSession=session;view.resourceKind=kind;return true;
    }

`;
  value = value.slice(0, sessionAt) +
          `        // Helpers and the session were created by prepare_resources.
        Session *session=view.resourceSession;
        if(!session){error="FSR4 resources are preparing";return false;}
        kind=view.resourceKind;
` + value.slice(end);
  value = value.slice(0, encodeAt) + body + value.slice(encodeAt);
  // MacLauncher composes the caller's source alpha into every output, so
  // the model always renders into the output copy.
  replace(
      '        const bool copyOutput = needsOutputCopy && !directOutput;',
      '        const bool copyOutput = true;');
  replace(
      '        const bool directOutput = needsOutputCopy && !rgGeom.active && !rcas &&',
      '        const bool directOutput = false && needsOutputCopy && !rgGeom.active && !rcas &&');
  replace('        if (!slot) return fail(error);',
          '        if (!slot) return false;');
  replace(
      '            if (copyOutput) {\n                const Fsr4InputRect region{0,0,p.uw,p.uh};\n                copy(enc,m4,*slot,"copyOutput",view.outputCopy,frame.output,region,p.outputRegion.x,p.outputRegion.y,9984,false);\n            }',
      `            RegionConstants compose={{p.colorRegion.x,p.colorRegion.y,p.rw,p.rh},{p.outputRegion.x,p.outputRegion.y,p.uw,p.uh}};
            put(*slot,9984,compose);
            helper(enc,m4,*slot,"copyOutput","fsr411_compose",{{slot->constants,9984}},
                {view.outputCopy,frame.color,frame.output},MTLSizeMake(p.uw,p.uh,1));`);
  replace(
      '"fsr411_snapshot","fsr411_exposure","fsr411_init_exposure","fsr411_retire"',
      '"fsr411_snapshot","fsr411_exposure","fsr411_init_exposure","fsr411_retire","fsr411_compose"');
  // A graphics package stores identical native model files once.
  replace('json(dir+"/fsr411_native_manifest.json",error)',
          'json(maclauncher::payloadFile(dir+"/fsr411_native_manifest.json"),error)');
  for (const file of ['"/fsr411_native_weights.bin"', '"/fsr411_native_params.bin"'])
    replace('ns(dir+' + file + ')', 'ns(maclauncher::payloadFile(dir+' + file + '))');
  return {
    source : value,
    adaptations : changes,
    preparationBoundary : {sha256Input : original.length, sourceSetup : setup}
  };
}
export function adaptHelpers(original) {
  if (original.includes('fsr411_compose'))
    throw Error('FSR4 helper adaptation already applied.');
  return original + `
// Preserve the caller's actual alpha without changing the original model RGB.
// Source alpha is bilinearly resized within the exact source ROI on the GPU.
kernel void fsr411_compose(texture2d<float,access::read> model [[texture(0)]],
 texture2d<float,access::read> color [[texture(1)]],texture2d<float,access::write> output [[texture(2)]],
 constant Region&r [[buffer(0)]],uint2 p [[thread_position_in_grid]]) {
 if(any(p>=r.destination.zw))return;
 float2 at=(float2(p)+.5)*float2(r.source.zw)/float2(r.destination.zw)-.5;
 int2 base=int2(floor(at));float2 mix=fract(at);int2 limit=int2(r.source.zw)-1;
 uint2 p00=uint2(clamp(base,int2(0),limit))+r.source.xy;
 uint2 p10=uint2(clamp(base+int2(1,0),int2(0),limit))+r.source.xy;
 uint2 p01=uint2(clamp(base+int2(0,1),int2(0),limit))+r.source.xy;
 uint2 p11=uint2(clamp(base+int2(1,1),int2(0),limit))+r.source.xy;
 float alpha=mix(mix(color.read(p00).a,color.read(p10).a,mix.x),mix(color.read(p01).a,color.read(p11).a,mix.x),mix.y);
 output.write(float4(model.read(p).rgb,alpha),p+r.destination.xy);
}
`.replaceAll('float2 mix=', 'float2 fraction=')
                        .replaceAll('mix.x', 'fraction.x')
                        .replaceAll('mix.y', 'fraction.y');
}

// The shared kernel loader and the Lite session live in upstream's include
// file. Generated MSL is compiled by Metal with the offline per-stage math
// policy; the macOS 13 deployment target needs explicit availability checks.
export function adaptLiteSession(original) {
  const replace=(before,after)=>{if(original.split(before).length!==2)throw Error('FSR4 Lite adaptation changed: '+before.slice(0,80));original=original.replace(before,after);};
  replace(`        options.languageVersion=(stage == "post_mpp" || k.preTensorProjection)
            ? MTLLanguageVersion4_0 : MTLLanguageVersion2_3;
        NSString *mode=entry[@"metal_math_mode"] ?: @"default";
        if ([mode isEqual:@"ordered-no-contract"]) {
            options.mathMode=MTLMathModeSafe;
            options.mathFloatingPointFunctions=MTLMathFloatingPointFunctionsPrecise;
        } else if ([mode isEqual:@"relaxed-fastfn"]) {
            options.mathMode=MTLMathModeRelaxed;
            options.mathFloatingPointFunctions=MTLMathFloatingPointFunctionsFast;
        } else if (![mode isEqual:@"default"]) {
            error="unsupported runtime math mode: "+stage;return false;
        }`,
`        options.languageVersion=MTLLanguageVersion2_3;
        if (stage == "post_mpp" || k.preTensorProjection) {
            if (@available(macOS 26.0,*)) options.languageVersion=MTLLanguageVersion4_0;
            else {error="Metal 4 shader requires macOS 26: "+stage;return false;}
        }
        NSString *mode=entry[@"metal_math_mode"] ?: @"default";
        if (![mode isEqual:@"ordered-no-contract"] && ![mode isEqual:@"relaxed-fastfn"] && ![mode isEqual:@"default"]) {
            error="unsupported runtime math mode: "+stage;return false;
        }
        if (@available(macOS 15.0,*)) {
            const bool ordered=[mode isEqual:@"ordered-no-contract"], relaxed=[mode isEqual:@"relaxed-fastfn"];
            options.mathMode=ordered?MTLMathModeSafe:relaxed?MTLMathModeRelaxed:MTLMathModeFast;
            options.mathFloatingPointFunctions=ordered?MTLMathFloatingPointFunctionsPrecise:MTLMathFloatingPointFunctionsFast;
        } else {error="FSR4 shader arithmetic requires macOS 15 or newer";return false;}`);
  // The provider never runs Python in the game; the Lite Lossy initializer
  // identity is pinned below instead.
  replace('    if(lossy && !sourceBundle_ && !run(@[@"python3",ns(root_+"/tools/fsr412/model_data.py"),@"--verify",@"--root",ns(root_)],error)) return nullptr;',
    '    // Immutable initializer and native cache identities are validated below.');
  replace('        if (sourceBundle_ && ![expectedHash isEqual:@"899dc09a238930f67742165d0c8f741150cc3ec83780198588256aaec655d981"]) {',
    '        if (![expectedHash isEqual:@"899dc09a238930f67742165d0c8f741150cc3ec83780198588256aaec655d981"]) {');
  return original;
}

// Floating-point std::from_chars needs macOS 26. Settings text is parsed in
// the C locale with the same whole-value rule.
export function adaptReducedGrid(original) {
  const before = `    const auto result = std::from_chars(text.data(), end, value);
    if (result.ec != std::errc{} || result.ptr != end || !valid(value)) return false;`;
  if (original.split(before).length !== 2 || original.split('namespace detail {\n').length !== 2)
    throw Error('FSR4 reduced-grid adaptation changed.');
  return original.replace('namespace detail {\n', '#include <cerrno>\n#include <type_traits>\n#include <xlocale.h>\nnamespace detail {\n').replace(before,
`    if constexpr (std::is_floating_point_v<T>) {
        if (text.empty() || text.find_first_of(" \\t\\n\\r\\f\\v") != std::string::npos) return false;
        char *stop = nullptr;
        errno = 0;
        const double parsed = strtod_l(text.c_str(), &stop, LC_C_LOCALE);
        if (errno || stop != text.c_str() + text.size()) return false;
        value = T(parsed);
        if (!valid(value)) return false;
    } else {
        const auto result = std::from_chars(text.data(), end, value);
        if (result.ec != std::errc{} || result.ptr != end || !valid(value)) return false;
    }`);
}
