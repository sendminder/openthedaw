#include "Effects.h"

namespace otd {
namespace {
struct Biquad {
    double b0 = 1, b1 = 0, b2 = 0, a1 = 0, a2 = 0, z1[2]{}, z2[2]{};
    // Audio EQ Cookbook coefficients, shelf slope = 1 and bell Q = 1.
    Biquad(double hz, double db, int shape) {
        const double a = std::pow(10.0, db / 40.0);
        const double w = tau * hz / rate, c = std::cos(w), s = std::sin(w);
        const double t = std::sqrt(2 * a) * s;
        const double p = a + 1, m = a - 1;
        double a0;
        if (shape == 0) {
            b0 = a * (p - m * c + t);
            b1 = 2 * a * (m - p * c);
            b2 = a * (p - m * c - t);
            a0 = p + m * c + t;
            a1 = -2 * (m + p * c);
            a2 = p + m * c - t;
        } else if (shape == 1) {
            b0 = 1 + s * a / 2;
            b1 = -2 * c;
            b2 = 1 - s * a / 2;
            a0 = 1 + s / (2 * a);
            a1 = -2 * c;
            a2 = 1 - s / (2 * a);
        } else {
            b0 = a * (p + m * c + t);
            b1 = -2 * a * (m + p * c);
            b2 = a * (p + m * c - t);
            a0 = p - m * c + t;
            a1 = 2 * (m - p * c);
            a2 = p - m * c - t;
        }
        b0 /= a0;
        b1 /= a0;
        b2 /= a0;
        a1 /= a0;
        a2 /= a0;
    }
    float step(int ch, double x) {
        const double y = b0 * x + z1[ch];
        z1[ch] = b1 * x - a1 * y + z2[ch];
        z2[ch] = b2 * x - a2 * y;
        return static_cast<float>(y);
    }
};

class Equalizer final : public Effect {
    Biquad lo, mid, hi;

  public:
    explicit Equalizer(const var& p) : lo(180, p["Low"], 0), mid(1050, p["Mid"], 1), hi(4800, p["High"], 2) {}
    void reset() override {
        for (auto b : {&lo, &mid, &hi})
            for (int ch = 0; ch < 2; ++ch)
                b->z1[ch] = b->z2[ch] = 0;
    }
    void process(Audio& a, int n, int) noexcept override {
        for (int c = 0; c < 2; ++c) {
            auto* x = a.getWritePointer(c);
            for (int i = 0; i < n; ++i)
                x[i] = hi.step(c, mid.step(c, lo.step(c, x[i])));
        }
    }
};

class Compressor final : public Effect {
    float threshold, amount, attack, release, current = 1;

  public:
    explicit Compressor(const var& p)
        : threshold(toGain(p["Threshold"])), amount(1.0f / float(p["Ratio"]) - 1.0f),
          attack(std::exp(-1000.0f / (rate * float(p["Attack"])))),
          release(std::exp(-1000.0f / (rate * float(p["Release"])))) {}
    void reset() override {
        current = 1;
    }
    void process(Audio& a, int n, int) noexcept override {
        auto* l = a.getWritePointer(0);
        auto* r = a.getWritePointer(1);
        for (int i = 0; i < n; ++i) {
            const float pk = std::max(std::abs(l[i]), std::abs(r[i]));
            const float gain = pk > threshold ? std::pow(pk / threshold, amount) : 1.0f;
            const float c = gain < current ? attack : release;
            current = gain + c * (current - gain);
            l[i] *= current;
            r[i] *= current;
        }
    }
};

// Stereo-linked sample peak limiter. No true-peak metering or LUFS normalization.
class Limiter final : public Effect {
    float drive, ceiling, reduction = 1;
    const float release = std::exp(-1.0f / (rate * .085f));

  public:
    explicit Limiter(const var& p) : drive(toGain(p["Gain"])), ceiling(toGain(p["Ceiling"])) {}
    void reset() override {
        reduction = 1;
    }
    void process(Audio& a, int n, int) noexcept override {
        auto* l = a.getWritePointer(0);
        auto* r = a.getWritePointer(1);
        for (int i = 0; i < n; ++i) {
            const float pk = drive * std::max(std::abs(l[i]), std::abs(r[i]));
            const float gain = pk > ceiling ? ceiling / pk : 1.0f;
            reduction = std::min(gain, 1 + release * (reduction - 1));
            l[i] *= drive * reduction;
            r[i] *= drive * reduction;
        }
    }
};

// A tempo-locked sixteenth-note gate for audio that has no editable notes.
// Compute the envelope from the transport frame so seeks, loops and offline
// renders stay in phase. Edges slope over 5 ms to avoid discontinuities.
class Pocket final : public Effect {
    static constexpr float pattern[] = {1,    .26f, .55f, .96f, .72f, .22f, 1,    .24f,
                                        .84f, .27f, .92f, .3f,  .63f, .94f, .31f, .81f};
    const double eighth;
    const float depth, swing, sustain;

  public:
    Pocket(const var& p, double bpm)
        : eighth(rate * 30. / bpm), depth(float(p["Depth"]) * .01f), swing(float(p["Swing"]) * .01f),
          sustain(float(p["Sustain"]) * .01f) {}
    void reset() override {}
    void process(Audio& a, int n, int frame) noexcept override {
        if (depth == 0)
            return;
        auto* left = a.getWritePointer(0);
        auto* right = a.getWritePointer(1);
        for (int i = 0; i < n; ++i) {
            const double phase = (frame + i) / eighth;
            const int beat = static_cast<int>(std::floor(phase));
            const double fraction = phase - beat;
            const bool late = fraction >= swing;
            const auto slot = (2 * beat + int(late)) & 15;
            const double length = eighth * (late ? (1 - swing) : swing);
            const double at = eighth * (late ? fraction - swing : fraction);
            const auto envelope = std::clamp(std::min(at, length * sustain - at) / (rate * .005), 0., 1.);
            const float gain = 1.f - depth * (1.f - pattern[slot] * float(envelope));
            left[i] *= gain;
            right[i] *= gain;
        }
    }
};

class Echo final : public Effect {
    int size, at = 0;
    Audio line;
    float mix;

  public:
    explicit Echo(const var& p)
        : size(std::max(1, juce::roundToInt(double(p["Delay"]) * rate / 1000))), line(2, size),
          mix(float(p["Mix"]) * .01f) {
        reset();
    }
    void reset() override {
        line.clear();
        at = 0;
    }
    void process(Audio& a, int n, int) noexcept override {
        for (int i = 0; i < n; ++i) {
            for (int ch = 0; ch < 2; ++ch) {
                const auto dry = a.getSample(ch, i);
                a.addSample(ch, i, line.getSample(ch, at) * mix);
                line.setSample(ch, at, dry);
            }
            if (++at == size)
                at = 0;
        }
    }
};
} // namespace

std::unique_ptr<Effect> makeBuiltin(const String& type, const var& p, double bpm) {
    if (type == "pocket")
        return std::make_unique<Pocket>(p, bpm);
    if (type == "eq")
        return std::make_unique<Equalizer>(p);
    if (type == "compressor")
        return std::make_unique<Compressor>(p);
    if (type == "limiter")
        return std::make_unique<Limiter>(p);
    if (type == "echo")
        return std::make_unique<Echo>(p);
    throw std::runtime_error("Unknown effect " + type.toStdString());
}
} // namespace otd
