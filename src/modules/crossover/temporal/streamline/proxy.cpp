#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <array>
#include <cstddef>
#include <cstring>
#include <initializer_list>
#include <sl_core_api.h>
#include "../dxmt/streamline-camera.hpp"
#include "../dxmt/streamline-resources.hpp"
#include "exports.hpp"

static_assert(offsetof(sl::Constants, motionVectorsJittered) == 450, "Streamline Constants ABI changed");
static_assert(sizeof(sl::BaseStructure) == 32, "Streamline BaseStructure ABI changed");
extern "C" { void *maclauncherTargets[maclauncherExportCount] = {}; }
namespace {
HMODULE selfModule;
INIT_ONCE initialized = INIT_ONCE_STATIC_INIT;
HMODULE originalModule;
BOOL CALLBACK initialize(PINIT_ONCE, void *, void **) {
    wchar_t file[32768];const DWORD count = GetModuleFileNameW(selfModule, file, 32768);
    if (!count || count >= 32768) return FALSE;
    wchar_t *name = wcsrchr(file, L'\\');if (!name) return FALSE;
    wcscpy_s(name + 1, 32768 - (name + 1 - file), L"maclauncher_streamline_original.dll");
    originalModule = LoadLibraryExW(file, nullptr, LOAD_WITH_ALTERED_SEARCH_PATH);
    return originalModule != nullptr;
}
template<class T> T original(const char *name) {
    InitOnceExecuteOnce(&initialized, initialize, nullptr, nullptr);
    return originalModule ? reinterpret_cast<T>(GetProcAddress(originalModule, name)) : nullptr;
}
struct Entry { uint64_t age = 0; uint32_t frame = 0, viewport = 0; bool valid = false; RSTemporalCamera value{}; bool deferredPublished=false; };
std::array<Entry, 128> entries;
SRWLOCK cacheLock = SRWLOCK_INIT;
uint64_t age = 0;
maclauncher_streamline::ResourceTags resourceTags;
void remember(uint32_t frame, uint32_t viewport, const RSTemporalCamera *value,bool deferredPublished=false) {
    AcquireSRWLockExclusive(&cacheLock);
    Entry *target = &entries[0];
    for (auto &entry : entries) {
        if (entry.age && entry.frame == frame && entry.viewport == viewport) { target = &entry;break; }
        if (entry.age < target->age) target = &entry;
    }
    *target = { ++age, frame, viewport, value != nullptr, value ? *value : RSTemporalCamera{},deferredPublished };
    ReleaseSRWLockExclusive(&cacheLock);
}
bool lookup(uint32_t frame, uint32_t viewport, RSTemporalCamera &value,bool*deferredPublished=nullptr) {
    bool found = false;AcquireSRWLockShared(&cacheLock);
    for (const auto &entry : entries) if (entry.age && entry.frame == frame && entry.viewport == viewport) {
        found = entry.valid;if (found) value = entry.value;if(deferredPublished)*deferredPublished=entry.deferredPublished;break;
    }
    ReleaseSRWLockShared(&cacheLock);return found;
}
bool viewport(const sl::BaseStructure **inputs, uint32_t count, uint32_t &id) {
    if (!inputs || count > 256) return false;
    bool found = false;
    for (uint32_t i = 0; i < count; ++i) {
        auto item = inputs[i];unsigned links = 0;
        while (item && links++ < 32) {
            if (item->structType == sl::ViewportHandle::s_structType) {
                if (item->structVersion != 1) return false;
                const auto next = uint32_t(*static_cast<const sl::ViewportHandle *>(item));
                if (found && next != id) return false;
                found = true;id = next;
            }
            item = item->next;
        }
        if (item) return false;
    }
    return found;
}
// MacLauncher's NGX core, under either name its routes place in system32: the
// game's NGX loads one of nvngx.dll and _nvngx.dll.
HMODULE ngxCore(std::initializer_list<const char *> symbols) {
    for (const auto name : {L"nvngx.dll", L"_nvngx.dll"})
        if (const auto module = GetModuleHandleW(name))
            for (const auto symbol : symbols) if (GetProcAddress(module, symbol)) return module;
    return nullptr;
}
using SetCamera = int (__cdecl *)(const RSTemporalCamera *);
using ClearCamera = void (__cdecl *)();
thread_local const RSTemporalCamera *activeCamera = nullptr;
struct CameraScope {
    RSTemporalCamera value{};
    const RSTemporalCamera *previous;
    SetCamera set = nullptr;ClearCamera clear = nullptr;bool deferred=false;
    explicit CameraScope(const RSTemporalCamera *next,bool deferredOnly=false,bool deferredPublished=false) : previous(activeCamera) {
        auto ngx = ngxCore({"MacLauncherSetTemporalCamera"});
        if (ngx) { set = reinterpret_cast<SetCamera>(GetProcAddress(ngx, "MacLauncherSetTemporalCamera"));clear = reinterpret_cast<ClearCamera>(GetProcAddress(ngx, "MacLauncherClearTemporalCamera")); }
        if (!set || !clear) {
            auto bridge=GetModuleHandleW(L"maclauncher-temporal-camera.dll");
            if(!bridge)bridge=LoadLibraryW(L"maclauncher-temporal-camera.dll");
            set=bridge?reinterpret_cast<SetCamera>(GetProcAddress(bridge,"MacLauncherSetTemporalCamera")):nullptr;
            clear=bridge?reinterpret_cast<ClearCamera>(GetProcAddress(bridge,"MacLauncherClearTemporalCamera")):nullptr;
            deferred=set&&clear;
        }
        if (!set || !clear) return;
        if(deferredOnly&&!deferred){set=nullptr;clear=nullptr;return;}
        // The builtin bridge binds the next native encode, which occurs after
        // Evaluate returns. Leave it pending; a second viewport is ambiguous.
        if(deferred){if(!deferredPublished){if(next)set(next);else clear();}return;}
        clear();activeCamera = nullptr;
        if (next) { value = *next;if (set(&value)) activeCamera = &value; }
    }
    ~CameraScope() {
        if (!set || !clear || deferred) return;
        clear();activeCamera = previous;if (previous) set(previous);
    }
};
using SetResources=int (__cdecl *)(const void*);
using ClearResources=void (__cdecl *)();
thread_local const MLStreamlineResourcesV2 *activeResources=nullptr;
struct ResourceScope {
    MLStreamlineResourcesV2 value{};MLStreamlineResources legacy{};const MLStreamlineResourcesV2 *previous;SetResources set=nullptr;ClearResources clear=nullptr;bool version2=false;
    bool publish(const MLStreamlineResourcesV2*next){if(!next)return false;
        if(version2)return set(next)!=0;
        for(const auto&image:next->images)if(image.reserved&ML_SL_IMAGE_SNAPSHOT)return false;
        std::memcpy(&legacy,next,sizeof(legacy));legacy.size=sizeof(legacy);legacy.version=1;return set(&legacy)!=0;
    }
    explicit ResourceScope(const MLStreamlineResourcesV2 *next):previous(activeResources){
        auto ngx=ngxCore({"MacLauncherSetStreamlineResourcesV2","MacLauncherSetStreamlineResourcesV1"});
        if(ngx){set=reinterpret_cast<SetResources>(GetProcAddress(ngx,"MacLauncherSetStreamlineResourcesV2"));clear=reinterpret_cast<ClearResources>(GetProcAddress(ngx,"MacLauncherClearStreamlineResourcesV2"));version2=set&&clear;
            if(!version2){set=reinterpret_cast<SetResources>(GetProcAddress(ngx,"MacLauncherSetStreamlineResourcesV1"));clear=reinterpret_cast<ClearResources>(GetProcAddress(ngx,"MacLauncherClearStreamlineResourcesV1"));}}
        if(!set||!clear)return;clear();activeResources=nullptr;
        if(next){value=*next;if(publish(&value))activeResources=&value;}
    }
    ~ResourceScope(){if(!set||!clear)return;clear();activeResources=previous;if(previous&&!publish(previous))activeResources=nullptr;}
};
}
extern "C" void *maclauncherResolveExport(uint32_t index) {
    if (index < maclauncherExportCount) if (auto address = original<void *>(maclauncherExportNames[index])) {
        InterlockedExchangePointer(&maclauncherTargets[index], address);return address;
    }
    RaiseException(EXCEPTION_ILLEGAL_INSTRUCTION, EXCEPTION_NONCONTINUABLE, 0, nullptr);
    return nullptr;
}
extern "C" BOOL WINAPI DllMain(HINSTANCE module, DWORD reason, LPVOID) {
    if (reason == DLL_PROCESS_ATTACH) selfModule = module;
    return TRUE;
}
extern "C" sl::Result slSetConstants(const sl::Constants &values, const sl::FrameToken &frame, const sl::ViewportHandle &view) {
    const auto fn = original<PFun_slSetConstants *>("slSetConstants");if (!fn) return sl::Result::eErrorMissingOrInvalidAPI;
    const auto frameId = uint32_t(frame), viewId = uint32_t(view);
    RSTemporalCamera camera{};const bool valid = maclauncher_streamline::camera(values, frameId, viewId, camera);
    const auto result = fn(values, frame, view);
    resourceTags.beginFrame(frameId,viewId,valid&&result==sl::Result::eOk);
    // Direct NGX callers may use Streamline only for constants/Reflex. Its
    // native next-scale bridge needs these constants before the later encode;
    // the exact NGX/DXMT paths still bind only around their own evaluation.
    CameraScope pending(valid&&result==sl::Result::eOk?&camera:nullptr,true);
    remember(frameId, viewId, valid && result == sl::Result::eOk ? &camera : nullptr,pending.deferred);
    return result;
}
extern "C" sl::Result slSetD3DDevice(void *device){
    const auto fn=original<PFun_slSetD3DDevice*>("slSetD3DDevice");if(!fn)return sl::Result::eErrorMissingOrInvalidAPI;
    const auto result=fn(device);resourceTags.setDevice(result==sl::Result::eOk?device:nullptr);
    AcquireSRWLockExclusive(&cacheLock);entries={};age=0;ReleaseSRWLockExclusive(&cacheLock);return result;
}
extern "C" sl::Result slSetTag(const sl::ViewportHandle &view,const sl::ResourceTag *tags,uint32_t count,sl::CommandBuffer *commands){
    const auto fn=original<PFun_slSetTag*>("slSetTag");if(!fn)return sl::Result::eErrorMissingOrInvalidAPI;
    auto captured=resourceTags.capture(tags,count,commands);
    const auto result=fn(view,tags,count,commands);resourceTags.rememberCaptured(false,0,uint32_t(view),std::move(captured),result==sl::Result::eOk);return result;
}
#if !defined(MACLAUNCHER_HAS_SL_SET_TAG_FOR_FRAME) || MACLAUNCHER_HAS_SL_SET_TAG_FOR_FRAME
extern "C" sl::Result slSetTagForFrame(const sl::FrameToken &frame,const sl::ViewportHandle &view,const sl::ResourceTag *tags,uint32_t count,sl::CommandBuffer *commands){
    const auto fn=original<PFun_slSetTagForFrame*>("slSetTagForFrame");if(!fn)return sl::Result::eErrorMissingOrInvalidAPI;
    auto captured=resourceTags.capture(tags,count,commands);
    const auto result=fn(frame,view,tags,count,commands);resourceTags.rememberCaptured(true,uint32_t(frame),uint32_t(view),std::move(captured),result==sl::Result::eOk);return result;
}
#endif
extern "C" sl::Result slEvaluateFeature(sl::Feature feature, const sl::FrameToken &frame, const sl::BaseStructure **inputs, uint32_t count, sl::CommandBuffer *commands) {
    const auto fn = original<PFun_slEvaluateFeature *>("slEvaluateFeature");if (!fn) return sl::Result::eErrorMissingOrInvalidAPI;
    if (feature != sl::kFeatureDLSS) return fn(feature, frame, inputs, count, commands);
    uint32_t viewId = 0;RSTemporalCamera camera{};
    const bool hasView=viewport(inputs,count,viewId);
    if(!hasView)resourceTags.invalidateEvaluation();
    bool deferredPublished=false;
    const bool valid = hasView && lookup(uint32_t(frame), viewId, camera,&deferredPublished);
    const auto tagged=hasView?resourceTags.take(uint32_t(frame),viewId,inputs,count,commands):maclauncher_streamline::TaggedFrame{};
    const auto resources=maclauncher_streamline::resources(tagged);
    CameraScope scope(valid ? &camera : nullptr,false,deferredPublished);
    ResourceScope resourceScope(valid&&resources.epoch?&resources:nullptr);
    return fn(feature, frame, inputs, count, commands);
}
extern "C" sl::Result slShutdown() {
    if(auto bridge=GetModuleHandleW(L"maclauncher-temporal-camera.dll"))
        if(auto clear=reinterpret_cast<ClearCamera>(GetProcAddress(bridge,"MacLauncherClearTemporalCamera")))clear();
    const auto fn = original<PFun_slShutdown *>("slShutdown");if (!fn) return sl::Result::eErrorMissingOrInvalidAPI;
    const auto result = fn();resourceTags.clear();AcquireSRWLockExclusive(&cacheLock);entries = {};age = 0;ReleaseSRWLockExclusive(&cacheLock);
    return result;
}
