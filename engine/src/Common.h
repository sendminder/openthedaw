#pragma once
#include <atomic>
#include <cstdint>
#include <juce_audio_devices/juce_audio_devices.h>
#include <juce_audio_formats/juce_audio_formats.h>
#include <juce_audio_processors_headless/juce_audio_processors_headless.h>
#include <map>
#include <memory>
#include <stdexcept>
#include <vector>

namespace otd {
using juce::Array;
using juce::File;
using juce::String;
using juce::var;
using Audio = juce::AudioBuffer<float>;
using Sample = std::shared_ptr<Audio>;
constexpr int rate = 48000;
constexpr int block = 512;
constexpr int maxFrames = 30 * 60 * rate;
constexpr int ppq = 960;
constexpr double pi = juce::MathConstants<double>::pi;
constexpr double tau = juce::MathConstants<double>::twoPi;

inline void require(bool ok, const String& message) {
    if (!ok)
        throw std::runtime_error(message.toStdString());
}
inline var object(std::initializer_list<std::pair<juce::Identifier, var>> items = {}) {
    auto* obj = new juce::DynamicObject;
    for (const auto& [k, v] : items)
        obj->setProperty(k, v);
    return obj;
}
inline const Array<var>& items(const var& a) {
    auto* list = a.getArray();
    require(list != nullptr, "Expected an array");
    return *list;
}
inline int frames(int ticks, double bpm) {
    return juce::roundToInt(std::floor(ticks * (60.0 * rate) / (bpm * ppq) + .5));
}
inline float toGain(float db) {
    return std::pow(10.0f, db * 0.05f);
}
inline double toDb(double value) {
    return 20 * std::log10(std::max(1e-6, value));
}
} // namespace otd
