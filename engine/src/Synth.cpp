#include "Media.h"

namespace otd {
namespace {
enum Voice { kick, snare, hat, bass, keys, lead, pad };
Voice voiceFor(const String& instrument, int pitch) {
    if (instrument == "drums") {
        if (pitch == 35 || pitch == 36)
            return kick;
        if (pitch == 37 || pitch == 38 || pitch == 39 || pitch == 40)
            return snare;
        return hat;
    }
    if (instrument == "bass")
        return bass;
    if (instrument == "keys")
        return keys;
    if (instrument == "lead")
        return lead;
    return pad;
}

void sound(float* dst, int count, Voice voice, int pitch, float velocity, juce::Random& noise) {
    const double omega = tau * juce::MidiMessage::getMidiNoteInHertz(pitch) / rate;
    double previous = 0;
    const double attack = voice == pad ? .16 : voice == keys ? .007 : voice == bass ? .003 : .0012;
    const double release = voice == pad ? .28 : voice == keys ? .08 : .012;
    const double tonal = std::clamp((pi / 2 - omega) / .35, 0.0, 1.0);
    for (int i = 0; i < count; ++i) {
        const double t = double(i) / rate;
        const double x = omega * i;
        const double env = std::min({1.0, (i + 1) / (rate * attack), (count - i) / (rate * release)});
        double sample = 0.0;
        switch (voice) {
        case kick:
            sample = .92 * std::sin(tau * (48 * t + 3.7 * (1 - std::exp(-35 * t)))) * std::exp(-10 * t);
            break;
        case snare:
            sample = (.55 * (2 * noise.nextFloat() - 1) + .36 * std::sin(tau * 190 * t)) * std::exp(-17 * t);
            break;
        case hat: {
            const double next = 2 * noise.nextFloat() - 1;
            sample = .21 * (next - previous) * std::exp(-(pitch == 46 ? 24 : 62) * t);
            previous = next;
            break;
        }
        case bass:
            sample = .61 * (std::sin(x) + .27 * tonal * std::sin(2 * x) + .09 * tonal * std::sin(3 * x)) *
                     std::exp(-1.85 * t);
            break;
        case keys:
            sample = .24 *
                     (std::sin(x + 1.05 * tonal * std::exp(-5 * t) * std::sin(2 * x)) +
                      .19 * tonal * std::sin(x * 2.003)) *
                     std::exp(-2.2 * t);
            break;
        case lead:
            sample = .39 * (std::sin(x + .35 * tonal * std::sin(3 * x)) + .28 * tonal * std::sin(2.006 * x)) *
                     std::exp(-5 * t);
            break;
        case pad:
            sample = .135 * (std::sin(x) + std::sin(x * 1.003) + .45 * std::sin(x * .499)) *
                     (.88 + .12 * std::cos(3 * t));
            break;
        }
        dst[i] += static_cast<float>(sample * velocity * env);
    }
}
} // namespace

Sample synthesize(const var& pattern, int count, double bpm) {
    require(count > 0 && count <= maxFrames && bpm > 0, "Invalid source size");
    auto sample = std::make_shared<Audio>(1, count);
    sample->clear();
    float* dst = sample->getWritePointer(0);
    juce::Random noise(1337 + int(pattern["seed"]));
    const auto instrument = pattern["instrument"].toString();
    const int origin = int(pattern["tick"]);
    int64_t work = 0;
    for (const auto& n : items(pattern["notes"])) {
        const int a = origin + int(n["tick"]);
        const int start = frames(a, bpm) - frames(origin, bpm);
        const int end = std::min(count, frames(a + int(n["lengthTicks"]), bpm) - frames(origin, bpm));
        require(start >= 0 && start < end, "Note outside playable region");
        work += end - start;
        require(work < rate * 60 * 60LL, "Pattern too dense");
        const int pitch = int(n["pitch"]);
        sound(dst + start, end - start, voiceFor(instrument, pitch), pitch, float(n["velocity"]) / 127.f,
              noise);
    }
    const auto mood = pattern["mood"].toString();
    // 50 is the original voicing. Interpolate the pole logarithmically so the
    // slider also gives fine control over the more heavily filtered sounds.
    const float base = mood == "dark" ? .125f : mood == "dreamy" ? .19f : mood == "bright" ? .86f : .54f;
    const int amount = pattern["toneAmount"].isVoid() ? 50 : int(pattern["toneAmount"]);
    require(amount >= 1 && amount <= 100, "Invalid tone strength");
    const float lighter = mood == "bright" ? .35f : .9f;
    const float stronger = mood == "bright" ? 1.f : mood == "dark" ? .02f : mood == "dreamy" ? .04f : .075f;
    const float limit = amount < 50 ? lighter : stronger;
    const float filter = amount == 50 ? base : base * std::pow(limit / base, std::abs(amount - 50) / 50.f);
    float last = 0;
    for (int i = 0; i < count; ++i) {
        last += filter * (dst[i] - last);
        dst[i] = last;
    }
    return sample;
}
} // namespace otd
