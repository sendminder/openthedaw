#include "Mixer.h"
#include "Media.h"

namespace otd {
namespace {
constexpr int maxDelay = 4 * rate;
constexpr int64_t cacheLimit = 768LL * 1024 * 1024;
struct Clip {
    Sample data;
    int start, length, offset;
    bool printed;
    void add(Audio& output, int position, int count) const noexcept {
        const int first = std::max(position, start);
        const int end = std::min(position + count, start + length);
        if (end <= first)
            return;
        const int edge = printed ? 0 : std::min(96, length / 2);
        for (int channel = 0; channel < 2; ++channel) {
            auto* dest = output.getWritePointer(channel, first - position);
            const auto* src =
                data->getReadPointer(std::min(channel, data->getNumChannels() - 1), offset + first - start);
            for (int i = first; i < end; ++i) {
                const float fade =
                    edge == 0 ? 1.f : float(std::min({edge, i - start + 1, start + length - i})) / edge;
                *dest++ += *src++ * fade;
            }
        }
    }
};

struct Delay {
    Audio data;
    int at = 0;
    void configure(int frames) {
        require(frames >= 0 && frames <= maxDelay, "Plugin latency exceeds the supported limit");
        data.setSize(2, frames);
        data.clear();
    }
    void process(Audio& a, int n) noexcept {
        const int size = data.getNumSamples();
        if (!size)
            return;
        for (int i = 0; i < n; ++i) {
            for (int c = 0; c < 2; ++c)
                std::swap(data.getWritePointer(c)[at], a.getWritePointer(c)[i]);
            if (++at == size)
                at = 0;
        }
    }
};

int clipLength(const var& c, double bpm) {
    if (c["type"].toString() == "audio")
        return c["lengthFrames"];
    const int begin = c["tick"];
    return frames(begin + int(c["lengthTicks"]), bpm) - frames(begin, bpm);
}
} // namespace

void SourceCache::prepare(const var& project) {
    std::map<String, Entry> next;
    int64_t used = 0;
    const double bpm = project["bpm"];
    require(bpm >= 40 && bpm <= 240, "Invalid tempo");
    for (const auto& t : items(project["tracks"])) {
        for (const auto& c : items(t["clips"])) {
            const auto key = c["sourceKey"].toString();
            require(key.isNotEmpty(), "Missing source key");
            if (next.contains(key))
                continue;
            const bool wave = c["type"].toString() == "audio";
            const int count = wave ? int(c["asset"]["frames"]) : clipLength(c, bpm);
            used += int64_t(count) * (wave ? 2 : 1) * sizeof(float);
            require(count > 0 && count <= maxFrames && used <= cacheLimit,
                    "Session exceeds in-memory audio limit (768 MiB)");
            if (auto it = active.find(key); it != active.end())
                next.emplace(key, it->second);
            else {
                auto b = wave ? decode(File(c["path"].toString())) : synthesize(c, count, bpm);
                require(b->getNumSamples() == count, "Audio length mismatch");
                auto shape = peaks(*b);
                next.emplace(key, Entry{std::move(b), shape});
            }
        }
    }
    active.swap(next);
}

var SourceCache::waveforms(const var& project) const {
    var result = object();
    for (const auto& t : items(project["tracks"]))
        for (const auto& c : items(t["clips"])) {
            if (bool(c["needsWave"]))
                result.getDynamicObject()->setProperty(juce::Identifier(c["sourceKey"].toString()),
                                                       active.at(c["sourceKey"].toString()).wave);
        }
    return result;
}

struct Mixer::Strip {
    String id;
    int latency = 0;
    std::atomic<float> left{1}, right{1};
    float currentL = 1, currentR = 1;
    bool audible = true;
    Audio work{2, block};
    std::vector<Clip> clips;
    std::vector<std::pair<String, std::unique_ptr<Effect>>> chain;
    Delay compensation;
    Strip* output = nullptr;

    Strip(const var& t, bool canHear, bool offline, double bpm) : id(t["id"].toString()), audible(canHear) {
        level(t["db"], t["pan"]);
        currentL = left.load();
        currentR = right.load();
        for (const auto& f : items(t["fx"])) {
            if (!bool(f["enabled"]))
                continue;
            const String type = f["type"].toString();
            auto fx = type == "vst3" ? hostVst(f, offline) : makeBuiltin(type, f["params"], bpm);
            require(fx->latency() >= 0 && fx->latency() <= maxDelay - latency, "Unsupported plugin latency");
            fx->inputLatency = latency;
            latency += fx->latency();
            chain.emplace_back(f["id"].toString(), std::move(fx));
        }
    }
    void reset() {
        for (auto& effect : chain)
            effect.second->reset();
        compensation.data.clear();
    }
    void level(float db, float pan) {
        const float gain = audible ? toGain(db) : 0.f;
        left.store(gain * std::min(1.f, 1.f - pan));
        right.store(gain * std::min(1.f, 1.f + pan));
    }
    void process(Audio& final, int count, int frame) noexcept {
        for (auto& effect : chain)
            effect.second->process(work, count, frame - effect.second->inputLatency);
        compensation.process(work, count);
        const float targetL = left.load(), targetR = right.load();
        auto& dest = output ? output->work : final;
        dest.addFromWithRamp(0, 0, work.getReadPointer(0), count, currentL, targetL);
        dest.addFromWithRamp(1, 0, work.getReadPointer(1), count, currentR, targetR);
        currentL = targetL;
        currentR = targetR;
    }
    void snapshots(var& states) {
        for (const auto& [key, fx] : chain) {
            String value = fx->snapshot();
            if (value.isNotEmpty())
                states.getDynamicObject()->setProperty(juce::Identifier(key), value);
        }
    }
};

Mixer::Mixer(const var& p, const SourceCache& cache, bool offline, const String& stem)
    : length(int(p["frames"])) {
    require(length > 0 && length <= maxFrames, "Invalid project length");
    const bool extracting = stem.isNotEmpty();
    const double bpm = p["bpm"];
    bool solo = false;
    if (!extracting) {
        master = std::make_unique<Strip>(p["master"], !bool(p["master"]["mute"]), offline, bpm);
        for (const auto& t : items(p["buses"])) {
            auto bus = std::make_unique<Strip>(t, !bool(t["mute"]), offline, bpm);
            bus->output = master.get();
            buses.push_back(std::move(bus));
        }
        for (const auto& t : items(p["tracks"]))
            solo |= bool(t["solo"]);
    }
    for (const auto& t : items(p["tracks"])) {
        if (extracting && t["id"].toString() != stem)
            continue;
        auto strip = std::make_unique<Strip>(
            t, extracting || (!bool(t["mute"]) && (!solo || bool(t["solo"]))), offline, bpm);
        strip->output = master.get();
        if (!extracting && t["out"].toString() != "master") {
            const auto dest = t["out"].toString();
            const auto bus = std::find_if(buses.begin(), buses.end(), [&](auto& b) { return b->id == dest; });
            require(bus != buses.end(), "Missing output bus");
            strip->output = bus->get();
        }
        for (const auto& c : items(t["clips"])) {
            auto b = cache.active.at(c["sourceKey"].toString()).audio;
            const int start = frames(c["tick"], bpm);
            const int n = clipLength(c, bpm), offset = c["offsetFrames"];
            require(start >= 0 && n > 0 && n <= length - start && offset >= 0 &&
                        n <= b->getNumSamples() - offset,
                    "Invalid clip span");
            // A full-length mix already contains its source edge fades. Once split,
            // treat the new edges like any other audio clip.
            const bool printed = bool(c["asset"]["rendered"]) && offset == 0 && b->getNumSamples() == n;
            strip->clips.push_back({b, start, n, offset, printed});
        }
        tracks.push_back(std::move(strip));
    }
    require(!extracting || tracks.size() == 1, "Choose a track to extract");
    const auto delay = [&](const Strip& s) {
        return s.latency + (s.output && s.output != master.get() ? s.output->latency : 0);
    };
    for (auto& t : tracks)
        latency = std::max(latency, delay(*t));
    for (auto& t : tracks)
        t->compensation.configure(latency - delay(*t));
    if (master)
        latency += master->latency;
}
Mixer::~Mixer() = default;
void Mixer::reset() {
    for (auto& t : tracks)
        t->reset();
    for (auto& t : buses)
        t->reset();
    if (master)
        master->reset();
}
void Mixer::level(const String& key, double gain, double pan) {
    for (auto* list : {&tracks, &buses})
        for (auto& t : *list)
            if (t->id == key)
                t->level(float(gain), float(pan));
    if (master && master->id == key)
        master->level(float(gain), float(pan));
}
var Mixer::states() {
    var result = object();
    for (auto* list : {&tracks, &buses})
        for (auto& t : *list)
            t->snapshots(result);
    if (master)
        master->snapshots(result);
    return result;
}
void Mixer::process(Audio& out, int position, int n) noexcept {
    juce::ScopedNoDenormals noDenormals;
    jassert(n >= 0 && n <= block);
    out.clear();
    if (master)
        master->work.clear();
    for (auto& b : buses)
        b->work.clear();
    for (auto& track : tracks) {
        track->work.clear();
        for (const auto& clip : track->clips)
            clip.add(track->work, position, n);
        track->process(out, n, position);
    }
    if (master) {
        const int head = position - latency + master->latency;
        for (auto& b : buses)
            b->process(out, n, head + b->latency);
        master->process(out, n, head);
    }
    for (int ch = 0; ch < 2; ++ch)
        for (int i = 0; i < n; ++i)
            if (!std::isfinite(out.getSample(ch, i))) {
                fault.store(true);
                out.clear();
                return;
            }
}

var render(const var& request) {
    SourceCache cache;
    const auto& project = request["project"];
    cache.prepare(project);
    Mixer mixer(project, cache, true, request["track"].toString());
    const int start = request["from"];
    const int end = request["to"];
    require(start >= 0 && start < end && end <= mixer.length + 10 * rate, "Invalid render range");
    const auto path = request["dest"].toString();
    std::unique_ptr<juce::AudioFormatWriter> output;
    if (path.isNotEmpty())
        output = writer(File(path), 2, bool(request["floatingPoint"]));
    int clipped = 0;
    double peak = 0, power = 0;
    Audio buffer(2, block);
    // Pre-roll from zero to preserve delay, plugin latency and compressor history.
    for (int at = 0; at < end + mixer.latency; at += block) {
        int count = std::min(block, end + mixer.latency - at);
        mixer.process(buffer, at, count);
        require(!mixer.fault.load(), "Non-finite plugin output");
        const int first = std::max(0, start + mixer.latency - at);
        if (first >= count)
            continue;
        for (int c = 0; c < 2; ++c) {
            const auto* data = buffer.getReadPointer(c);
            for (int j = first; j < count; ++j) {
                const double v = data[j];
                peak = std::max(peak, std::abs(v));
                power += v * v;
                if (std::abs(v) >= 1)
                    ++clipped;
            }
        }
        if (output)
            require(output->writeFromAudioSampleBuffer(buffer, first, count - first), "Cannot write WAV");
    }
    const int n = end - start;
    return object({{"peakDbFS", toDb(peak)},
                   {"rmsDbFS", toDb(std::sqrt(power / (2 * n)))},
                   {"clippedSamples", clipped},
                   {"frames", n},
                   {"seconds", double(n) / rate},
                   {"rate", rate}});
}
} // namespace otd
