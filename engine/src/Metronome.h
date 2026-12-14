#pragma once
#include "Common.h"

namespace otd {
// Output-only click. This stage never feeds the recorder or the offline render.
class Metronome {
    static constexpr int size = rate / 25;
    Audio clicks{2, size};

  public:
    Metronome() {
        for (int accent = 0; accent < 2; ++accent) {
            for (int i = 0; i < size; ++i) {
                const double t = double(i) / rate;
                const double env = std::min(1., i / 18.) * std::exp(-150 * t);
                clicks.setSample(
                    accent, i, float((accent ? .17 : .12) * env * std::sin(tau * t * (accent ? 1550 : 960))));
            }
        }
    }
    float add(Audio& output, int position, int count, double bpm) const noexcept {
        const double length = rate * 60. / bpm;
        const int beat = static_cast<int>(std::floor((position + .5) / length));
        float highest = 0;
        for (int i = std::max(0, beat); i <= beat + 1; ++i) {
            const int offset = juce::roundToInt(i * length) - position;
            const int at = std::max(0, offset), source = std::max(0, -offset);
            const int n = std::min(count - at, size - source);
            if (n <= 0)
                continue;
            const int ch = (i % 4 == 0) ? 1 : 0;
            for (int dst = 0; dst < 2; ++dst)
                output.addFrom(dst, at, clicks, ch, source, n);
            highest = std::max(highest, clicks.getMagnitude(ch, source, n));
        }
        return highest;
    }
};
} // namespace otd
