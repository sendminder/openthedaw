#pragma once
#include "Common.h"

namespace otd {
std::unique_ptr<juce::AudioFormatWriter> writer(const File& file, int channels = 2,
                                                bool floatingPoint = false);
Sample decode(const File& file);
var convert(const var& request);
var midiImport(const File& file);
void midiExport(const var& project, const File& dest, const String& only);
Sample synthesize(const var& pattern, int count, double bpm);
var peaks(const Audio& audio);
} // namespace otd
