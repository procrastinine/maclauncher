#pragma once
// Copyright (c) MacLauncher contributors. MIT license.
// DXMT's NGX and its Streamline capture (streamline-capture.cpp): the evaluation inputs the capture sets and restores
// on the calling thread, and the capture's installation at each NGX Init.
#include "camera-transport.hpp"
#include "streamline-transport.hpp"

namespace ml_streamline {
// Sets the camera of the next NGX evaluations on this thread (none when invalid or null) and returns the previous one.
RSTemporalCamera ExchangeCamera(const RSTemporalCamera *camera);
void RestoreCamera(const RSTemporalCamera &camera);
// Sets the tagged Streamline images of those evaluations (none when null or invalid) and returns the previous ones.
MLStreamlineResourcesV2 ExchangeResources(const MLStreamlineResourcesV2 *resources);
void RestoreResources(const MLStreamlineResourcesV2 &resources);
// Installs the capture in the process's Streamline interposer, once per loaded interposer.
void Hook();
} // namespace ml_streamline
