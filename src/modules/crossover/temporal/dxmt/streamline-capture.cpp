// Copyright (c) MacLauncher contributors. MIT license.
// DXMT's NGX captures what the game gives its Streamline interposer, which stays NVIDIA's signed sl.interposer.dll:
// in-memory detours on the interposer's slSetConstants, slSetD3DDevice, slSetTag, slSetTagForFrame,
// slEvaluateFeature and slShutdown exports, installed at each NGX Init. slSetConstants copies validated perspective
// constants for its frame token and viewport; slSetTag and slSetTagForFrame record the tagged Direct3D 11 images and
// copy those valid only during the call. slEvaluateFeature(sl::kFeatureDLSS) gives the NGX evaluations it makes on its
// thread the camera and images of its frame token and viewport, calls the original and restores the previous ones.
// Every detour returns the original result. Streamline's DLSS feature is 0; NGX numbers its features separately.
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <psapi.h>

#include <array>
#include <cstring>
#include <string>

#include <MinHook.h>
#include <sl_core_api.h>

#include "log/log.hpp"
#include "streamline-camera.hpp"
#include "streamline-capture.hpp"
#include "streamline-resources.hpp"

static_assert(sizeof(void *) == 8, "DXMT's NGX capture is x64");
static_assert(offsetof(sl::Constants, motionVectorsJittered) == 450, "Streamline Constants ABI changed");
static_assert(sizeof(sl::BaseStructure) == 32, "Streamline BaseStructure ABI changed");

namespace {
using SetConstants = PFun_slSetConstants *;
using SetD3DDevice = PFun_slSetD3DDevice *;
using SetTag = PFun_slSetTag *;
using SetTagForFrame = PFun_slSetTagForFrame *;
using EvaluateFeature = PFun_slEvaluateFeature *;
using Shutdown = PFun_slShutdown *;

// The camera of each frame token and viewport; the oldest of 128 is replaced.
struct Entry {
  uint64_t age = 0;
  uint32_t frame = 0, viewport = 0;
  bool valid = false;
  RSTemporalCamera value{};
};
std::array<Entry, 128> cameras;
uint64_t cameraAge = 0;
SRWLOCK cameraLock = SRWLOCK_INIT;
maclauncher_streamline::ResourceTags resourceTags;

void Remember(uint32_t frame, uint32_t viewport, const RSTemporalCamera *value) {
  AcquireSRWLockExclusive(&cameraLock);
  Entry *target = &cameras[0];
  for (auto &entry : cameras) {
    if (entry.age && entry.frame == frame && entry.viewport == viewport) {
      target = &entry;
      break;
    }
    if (entry.age < target->age)
      target = &entry;
  }
  *target = {++cameraAge, frame, viewport, value != nullptr, value ? *value : RSTemporalCamera{}};
  ReleaseSRWLockExclusive(&cameraLock);
}
bool Lookup(uint32_t frame, uint32_t viewport, RSTemporalCamera &value) {
  bool found = false;
  AcquireSRWLockShared(&cameraLock);
  for (const auto &entry : cameras)
    if (entry.age && entry.frame == frame && entry.viewport == viewport) {
      found = entry.valid;
      if (found)
        value = entry.value;
      break;
    }
  ReleaseSRWLockShared(&cameraLock);
  return found;
}
void Forget() {
  AcquireSRWLockExclusive(&cameraLock);
  cameras = {};
  cameraAge = 0;
  ReleaseSRWLockExclusive(&cameraLock);
}
// the viewport of an evaluation: exactly one, also through chains; conflicting or unversioned ones are none
bool Viewport(const sl::BaseStructure **inputs, uint32_t count, uint32_t &id) {
  if (!inputs || count > 256)
    return false;
  bool found = false;
  for (uint32_t i = 0; i < count; ++i) {
    auto item = inputs[i];
    unsigned links = 0;
    while (item && links++ < 32) {
      if (item->structType == sl::ViewportHandle::s_structType) {
        if (item->structVersion != 1)
          return false;
        const auto next = uint32_t(*static_cast<const sl::ViewportHandle *>(item));
        if (found && next != id)
          return false;
        found = true;
        id = next;
      }
      item = item->next;
    }
    if (item)
      return false;
  }
  return found;
}

// The interposers hooked in this process: one, or another after the game unloads and loads Streamline again.
constexpr unsigned kSlots = 4;
struct Slot {
  HMODULE module = nullptr;
  void *targets[6] = {};
  SetConstants set = nullptr;
  SetD3DDevice device = nullptr;
  SetTag tag = nullptr;
  SetTagForFrame frameTag = nullptr;
  EvaluateFeature evaluate = nullptr;
  Shutdown shutdown = nullptr;
};
Slot slots[kSlots];
SRWLOCK installLock = SRWLOCK_INIT;

sl::Result Capture(SetConstants original, const sl::Constants &values, const sl::FrameToken &frame,
                   const sl::ViewportHandle &view) {
  const uint32_t frameId = uint32_t(frame), viewId = uint32_t(view);
  RSTemporalCamera camera{};
  const bool valid = maclauncher_streamline::camera(values, frameId, viewId, camera);
  const sl::Result result = original(values, frame, view);
  const bool accepted = valid && result == sl::Result::eOk;
  resourceTags.beginFrame(frameId, viewId, accepted);
  Remember(frameId, viewId, accepted ? &camera : nullptr);
  return result;
}
sl::Result Device(SetD3DDevice original, void *device) {
  const sl::Result result = original(device);
  resourceTags.setDevice(result == sl::Result::eOk ? device : nullptr);
  Forget();
  return result;
}
sl::Result Tag(SetTag original, const sl::ViewportHandle &view, const sl::ResourceTag *tags, uint32_t count,
               sl::CommandBuffer *commands) {
  auto captured = resourceTags.capture(tags, count, commands);
  const sl::Result result = original(view, tags, count, commands);
  resourceTags.rememberCaptured(false, 0, uint32_t(view), std::move(captured), result == sl::Result::eOk);
  return result;
}
sl::Result FrameTag(SetTagForFrame original, const sl::FrameToken &frame, const sl::ViewportHandle &view,
                    const sl::ResourceTag *tags, uint32_t count, sl::CommandBuffer *commands) {
  auto captured = resourceTags.capture(tags, count, commands);
  const sl::Result result = original(frame, view, tags, count, commands);
  resourceTags.rememberCaptured(true, uint32_t(frame), uint32_t(view), std::move(captured), result == sl::Result::eOk);
  return result;
}
sl::Result Select(EvaluateFeature original, sl::Feature feature, const sl::FrameToken &frame,
                  const sl::BaseStructure **inputs, uint32_t count, sl::CommandBuffer *commands) {
  if (feature != sl::kFeatureDLSS)
    return original(feature, frame, inputs, count, commands);
  uint32_t viewId = 0;
  RSTemporalCamera camera{};
  const bool hasView = Viewport(inputs, count, viewId);
  if (!hasView)
    resourceTags.invalidateEvaluation();
  const bool valid = hasView && Lookup(uint32_t(frame), viewId, camera);
  const auto tagged = hasView ? resourceTags.take(uint32_t(frame), viewId, inputs, count, commands)
                              : maclauncher_streamline::TaggedFrame{};
  const auto resources = maclauncher_streamline::resources(tagged);
  // nested evaluations restore their caller's inputs
  const RSTemporalCamera previousCamera = ml_streamline::ExchangeCamera(valid ? &camera : nullptr);
  const MLStreamlineResourcesV2 previousResources =
      ml_streamline::ExchangeResources(valid && resources.epoch ? &resources : nullptr);
  const sl::Result result = original(feature, frame, inputs, count, commands);
  ml_streamline::RestoreResources(previousResources);
  ml_streamline::RestoreCamera(previousCamera);
  return result;
}
sl::Result End(Shutdown original) {
  const sl::Result result = original();
  resourceTags.clear();
  Forget();
  return result;
}

template <unsigned N>
sl::Result SetConstantsHook(const sl::Constants &values, const sl::FrameToken &frame, const sl::ViewportHandle &view) {
  return Capture(slots[N].set, values, frame, view);
}
template <unsigned N> sl::Result SetD3DDeviceHook(void *device) { return Device(slots[N].device, device); }
template <unsigned N>
sl::Result SetTagHook(const sl::ViewportHandle &view, const sl::ResourceTag *tags, uint32_t count,
                      sl::CommandBuffer *commands) {
  return Tag(slots[N].tag, view, tags, count, commands);
}
template <unsigned N>
sl::Result SetTagForFrameHook(const sl::FrameToken &frame, const sl::ViewportHandle &view, const sl::ResourceTag *tags,
                              uint32_t count, sl::CommandBuffer *commands) {
  return FrameTag(slots[N].frameTag, frame, view, tags, count, commands);
}
template <unsigned N>
sl::Result EvaluateFeatureHook(sl::Feature feature, const sl::FrameToken &frame, const sl::BaseStructure **inputs,
                               uint32_t count, sl::CommandBuffer *commands) {
  return Select(slots[N].evaluate, feature, frame, inputs, count, commands);
}
template <unsigned N> sl::Result ShutdownHook() { return End(slots[N].shutdown); }

// export names, their detours by slot, and where each slot keeps the original
constexpr const char *kNames[6] = {"slSetConstants", "slSetD3DDevice", "slSetTag",
                                   "slSetTagForFrame", "slEvaluateFeature", "slShutdown"};
template <unsigned N> constexpr std::array<void *, 6> Detours() {
  return {reinterpret_cast<void *>(SetConstantsHook<N>), reinterpret_cast<void *>(SetD3DDeviceHook<N>),
          reinterpret_cast<void *>(SetTagHook<N>),       reinterpret_cast<void *>(SetTagForFrameHook<N>),
          reinterpret_cast<void *>(EvaluateFeatureHook<N>), reinterpret_cast<void *>(ShutdownHook<N>)};
}
const std::array<void *, 6> detours[kSlots] = {Detours<0>(), Detours<1>(), Detours<2>(), Detours<3>()};
void **Originals(Slot &slot, unsigned i) {
  void **originals[6] = {reinterpret_cast<void **>(&slot.set),      reinterpret_cast<void **>(&slot.device),
                         reinterpret_cast<void **>(&slot.tag),      reinterpret_cast<void **>(&slot.frameTag),
                         reinterpret_cast<void **>(&slot.evaluate), reinterpret_cast<void **>(&slot.shutdown)};
  return originals[i];
}

// whether MinHook's jump is still at the target: a module loaded again at the same address has its original code
bool Detoured(const void *target, const void *detour) {
  const auto code = static_cast<const uint8_t *>(target);
  if (code[0] != 0xE9)
    return false;
  int32_t offset;
  std::memcpy(&offset, code + 1, sizeof(offset));
  const auto relay = code + 5 + offset;
  // MinHook's x64 relay is an absolute indirect jump (FF 25 00000000) to the detour
  uint64_t address;
  std::memcpy(&address, relay + 6, sizeof(address));
  return relay[0] == 0xFF && relay[1] == 0x25 && address == uint64_t(uintptr_t(detour));
}

// slSetConstants and slEvaluateFeature are required; the resource and shutdown exports are hooked where present
bool Install(unsigned n, HMODULE module, void *const (&targets)[6]) {
  Slot &slot = slots[n];
  for (void *target : slot.targets)
    if (target)
      MH_RemoveHook(target); // a target recorded for an earlier load of the module
  slot = {};
  bool created[6] = {};
  bool ok = true;
  for (unsigned i = 0; i < 6 && ok; i++)
    if (targets[i]) {
      created[i] = MH_CreateHook(targets[i], detours[n][i], Originals(slot, i)) == MH_OK;
      ok = created[i] || (i != 0 && i != 4);
    }
  for (unsigned i = 0; i < 6 && ok; i++)
    if (created[i])
      ok = MH_QueueEnableHook(targets[i]) == MH_OK;
  if (ok)
    ok = MH_ApplyQueued() == MH_OK;
  if (!ok) {
    for (unsigned i = 0; i < 6; i++)
      if (created[i])
        MH_RemoveHook(targets[i]);
    slot = {};
    return false;
  }
  slot.module = module;
  for (unsigned i = 0; i < 6; i++)
    slot.targets[i] = created[i] ? targets[i] : nullptr;
  return true;
}
} // namespace

void ml_streamline::Hook() {
  AcquireSRWLockExclusive(&installLock);
  HMODULE modules[1024];
  DWORD bytes = 0;
  if (!K32EnumProcessModules(GetCurrentProcess(), modules, sizeof(modules), &bytes))
    bytes = 0;
  static bool initialized = false;
  for (DWORD m = 0; m < bytes / sizeof(HMODULE) && m < 1024; m++) {
    const HMODULE module = modules[m];
    // the interposer is the module that exports Streamline's application API; its plugins export none of it
    void *targets[6];
    for (unsigned i = 0; i < 6; i++)
      targets[i] = reinterpret_cast<void *>(GetProcAddress(module, kNames[i]));
    if (!targets[0] || !targets[4] || !GetProcAddress(module, "slInit") || !GetProcAddress(module, "slGetNewFrameToken"))
      continue;
    unsigned n = kSlots;
    bool current = false;
    for (unsigned s = 0; s < kSlots; s++)
      if (slots[s].targets[0] == targets[0] && slots[s].targets[4] == targets[4]) {
        n = s;
        current = Detoured(targets[0], detours[s][0]) && Detoured(targets[4], detours[s][4]);
      }
    if (current)
      continue;
    for (unsigned s = 0; s < kSlots && n == kSlots; s++)
      if (!slots[s].module)
        n = s;
    if (n == kSlots) {
      dxmt::Logger::warn("Streamline capture: no free hook for another interposer");
      continue;
    }
    if (!initialized) {
      // keep this library and its detours mapped while the interposer jumps into them
      HMODULE self;
      if (!GetModuleHandleExW(GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | GET_MODULE_HANDLE_EX_FLAG_PIN,
                              reinterpret_cast<LPCWSTR>(&ml_streamline::Hook), &self))
        break;
      const MH_STATUS status = MH_Initialize();
      if (status != MH_OK && status != MH_ERROR_ALREADY_INITIALIZED)
        break;
      initialized = true;
    }
    char name[MAX_PATH] = "";
    GetModuleFileNameA(module, name, MAX_PATH);
    if (Install(n, module, targets)) {
      // a new Streamline session starts with new frame tokens
      Forget();
      dxmt::Logger::info(std::string("Streamline capture in ") + name);
    } else {
      dxmt::Logger::err(std::string("Streamline capture: could not hook ") + name);
    }
  }
  ReleaseSRWLockExclusive(&installLock);
}
