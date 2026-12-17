# Binary shader translation

This target builds vkd3d-shader 2.2 from the pinned upstream source for DXBC/DXIL and legacy Direct3D bytecode translation. The library loads from beside the native processor and runs independently of Wine, Vulkan drivers and shader authoring tools.

The unchanged generated headers in include/ come from the official 2.2 source archive https://dl.winehq.org/vkd3d/source/vkd3d-2.2.tar.xz (SHA-256: 6f8cdbfc52e36eb74ab6aff42b1e958c3d9af912ab8f23d16d63711f2bab051b). The upstream commit is ba11b4a87a784f1f7fc0f1ec24e7cd2f9152582e. spirv_grammar.h retains its Khronos license and generator/version notice; vkd3d_d3dx9shader.h is generated from the pinned vkd3d_d3dx9shader.idl by WIDL 11.19. All consumed translation C sources match the same release.

The vkd3d sources and owned frontend stubs are LGPL-2.1-or-later. The separate shared library remains replaceable with a compatible vkd3d-shader implementation. Proprietary model bytecode is read only from an explicitly selected local file and is never included in this target.
