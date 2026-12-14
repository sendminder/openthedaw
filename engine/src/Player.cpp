#include "Player.h"
#include "Media.h"

namespace otd {
Player::Player(bool test) : testMode(test) {
    if (testMode) {
        ready = true;
        lastTick = juce::Time::getMillisecondCounterHiRes();
        return;
    }
    manager.addAudioCallback(this);
}
Player::~Player() {
    if (!testMode) {
        manager.removeAudioCallback(this);
        manager.closeAudioDevice();
    }
    recorder.reset();
    disk.stopThread(3000);
}

var Player::devices() {
    Array<var> outputs, inputs;
    String name = testMode ? "Test clock" : "";
    if (!testMode) {
        if (auto* type = manager.getCurrentDeviceTypeObject()) {
            for (auto& s : type->getDeviceNames(false))
                outputs.add(s);
            for (auto& s : type->getDeviceNames(true))
                inputs.add(s);
        }
        if (auto* d = manager.getCurrentAudioDevice())
            name = d->getName();
    }
    return object({{"name", name},
                   {"connected", ready.load()},
                   {"rate", rate},
                   {"buffer", bufferSize},
                   {"input", inputName},
                   {"outputs", outputs},
                   {"inputs", inputs}});
}

void Player::open(bool input) {
    if (testMode)
        return;
    juce::AudioDeviceManager::AudioDeviceSetup setup;
    setup.outputDeviceName = outputName;
    if (input)
        setup.inputDeviceName = inputName;
    setup.sampleRate = rate;
    setup.bufferSize = bufferSize;
    setup.useDefaultInputChannels = false;
    if (input)
        setup.inputChannels.setBit(0);
    running = false;
    manager.closeAudioDevice();
    const auto error = manager.initialise(input ? 1 : 0, 2, nullptr, false, {}, &setup);
    require(error.isEmpty(), "Audio device: " + error);
    auto* d = manager.getCurrentAudioDevice();
    if (!d || d->getCurrentSampleRate() != rate) {
        manager.closeAudioDevice();
        throw std::runtime_error("Select an output supporting 48 kHz");
    }
    bufferSize = d->getCurrentBufferSizeSamples();
    if (input)
        require(!d->getActiveInputChannels().isZero(), "Microphone input unavailable");
}
var Player::configure(const var& r) {
    require(!recorder, "Finish recording before changing device");
    outputName = r["output"].toString();
    inputName = r["input"].toString();
    bufferSize = std::clamp(int(r["buffer"]), 128, 1024);
    try {
        open(false);
    } catch (const std::exception& e) {
        auto response = devices();
        response.getDynamicObject()->setProperty("error", String(e.what()));
        return response;
    }
    return devices();
}

var Player::load(const var& p) {
    require(!recorder, "Finish recording before editing");
    sources.prepare(p);
    auto next = std::make_unique<Mixer>(p, sources, false);
    const double bpm = p["bpm"];
    const auto id = p["id"].toString();
    const bool switched = id != projectId;
    projectId = id;
    {
        // The device manager already holds this lock while invoking its callback.
        // Only exchange pointers here. Destruction and preparation stay outside.
        const juce::ScopedLock guard(manager.getAudioCallbackLock());
        mix.swap(next);
        if (switched || tempo != bpm || cycleEnd > mix->length) {
            if (cycleEnd > 0 || switched)
                loop = false;
            cycleStart = cycleEnd = 0;
        }
        tempo = bpm;
        frame = std::min(frame.load(), mix->length);
    }
    return object({{"waves", sources.waveforms(p)}, {"latency", mix->latency}});
}
void Player::levels(const var& channels) {
    require(mix != nullptr, "No session loaded");
    for (auto& c : items(channels))
        mix->level(c["id"].toString(), c["db"], c["pan"]);
}

var Player::transport(const var& r) {
    require(mix != nullptr, "No session loaded");
    const String action = r["action"].toString();
    require(!recorder, "Stop recording first");
    if (testMode)
        advanceTestClock();
    if (action == "play")
        require(ready.load(), "No 48 kHz output available. Choose an audio device.");
    if (action == "click") {
        click = !click;
        return status();
    }
    if (action == "cycle" || action == "loop") {
        const int start = int(r["frame"]), end = int(r["end"]);
        const bool range = action == "cycle";
        require(!range || (start >= 0 && end > start && end <= mix->length), "Invalid loop region");
        const bool resume = running.exchange(false);
        {
            const juce::ScopedLock guard(manager.getAudioCallbackLock());
            loop = range || !loop.load();
            cycleStart = range ? start : 0;
            cycleEnd = range ? end : 0;
            if (range)
                frame = start;
        }
        if (range)
            mix->reset();
        running = resume;
        return status();
    }
    const bool outside = frame >= mix->length || (cycleEnd && (frame < cycleStart || frame >= cycleEnd));
    if (action == "seek" || action == "home" || (action == "play" && outside)) {
        const bool resume = action != "home" && (running.load() || action == "play");
        running = false;
        {
            const juce::ScopedLock guard(manager.getAudioCallbackLock());
            frame = action == "play" ? cycleStart : std::clamp(int(r["frame"]), 0, mix->length);
        }
        mix->reset();
        running = resume;
    } else if (action == "play")
        running = true;
    else if (action == "pause")
        running = false;
    else
        throw std::runtime_error("Unknown transport operation");
    return status();
}

var Player::audition(const var& request) {
    if (running || recorder || !ready)
        return false;
    const int pitch = int(request["pitch"]), velocity = int(request["velocity"]);
    require(pitch >= 0 && pitch < 128 && velocity > 0 && velocity <= 127, "Invalid audition note");
    const int ticks = ppq;
    const auto note = object({{"tick", 0}, {"lengthTicks", ticks}, {"pitch", pitch}, {"velocity", velocity}});
    const auto pattern = object({{"tick", 0},
                                 {"seed", 0},
                                 {"instrument", request["instrument"]},
                                 {"mood", request["mood"]},
                                 {"toneAmount", request["toneAmount"]},
                                 {"notes", Array<var>{note}}});
    auto next = synthesize(pattern, frames(ticks, 120), 120);
    next->applyGain(.32f);
    // Build and destroy buffers on the message thread. Crossfade the first 3 ms
    // when the musician drags rapidly across keys.
    {
        const juce::ScopedLock guard(manager.getAudioCallbackLock());
        if (auditionSample) {
            const int overlap = std::min(144, auditionSample->getNumSamples() - auditionAt);
            if (overlap > 0)
                next->addFromWithRamp(0, 0, auditionSample->getReadPointer(0, auditionAt), overlap, 1.f, 0.f);
        }
        auditionSample.swap(next);
        auditionAt = 0;
    }
    return true;
}

var Player::startRecording(const String& dest) {
    require(mix && !recorder, "Recording session unavailable");
    running = false;
    if (!disk.isThreadRunning())
        disk.startThread();
    try {
        open(true);
        auto next = std::make_unique<Recorder>(writer(File(dest), 1).release(), disk, rate * 2);
        const juce::ScopedLock guard(manager.getAudioCallbackLock());
        recorded = 0;
        dropouts = 0;
        inputPeak = 0;
        cycleStart = cycleEnd = 0;
        recordStart = std::min(frame.load(), mix->length);
        recorder = std::move(next);
        loop = false;
        lastTick = juce::Time::getMillisecondCounterHiRes();
        running = true;
    } catch (...) {
        try {
            open(false);
        } catch (...) {
        }
        throw;
    }
    return object({{"start", recordStart}});
}
var Player::stopRecording() {
    require(recorder != nullptr, "Not recording");
    if (testMode)
        advanceTestClock();
    std::unique_ptr<Recorder> final;
    {
        const juce::ScopedLock guard(manager.getAudioCallbackLock());
        running = false;
        recorder.swap(final);
    }
    final.reset();
    try {
        open(false);
    } catch (...) {
    }
    return object({{"start", recordStart}, {"frames", recorded.load()}, {"dropouts", dropouts.load()}});
}

void Player::audioDeviceAboutToStart(juce::AudioIODevice* d) {
    ready = d->getCurrentSampleRate() == rate;
}
void Player::audioDeviceStopped() {
    ready = false;
    running = false;
}
void Player::audioDeviceIOCallbackWithContext(const float* const* in, int inputs, float* const* out,
                                              int outputs, int count,
                                              const juce::AudioIODeviceCallbackContext&) {
    for (int i = 0; i < outputs; ++i)
        if (out[i])
            juce::FloatVectorOperations::clear(out[i], count);
    if (!mix || !ready)
        return;
    if (!running) {
        if (auditionSample && !recorder) {
            const int n = std::min(count, auditionSample->getNumSamples() - auditionAt);
            if (n > 0) {
                const float* src = auditionSample->getReadPointer(0, auditionAt);
                for (int ch = 0; ch < std::min(outputs, 2); ++ch)
                    if (out[ch])
                        juce::FloatVectorOperations::copy(out[ch], src, n);
                auditionAt += n;
            }
        }
        return;
    }
    if (auditionSample)
        auditionAt = auditionSample->getNumSamples();
    if (recorder) {
        if (recorded.load() + recordStart + count > maxFrames) {
            running = false;
            return;
        }
        if (inputs > 0 && in[0]) {
            float level = 0;
            for (int i = 0; i < count; ++i)
                level = std::max(level, std::abs(in[0][i]));
            auto seen = inputPeak.load();
            while (level > seen && !inputPeak.compare_exchange_weak(seen, level)) {
            }
        }
        if (inputs < 1 || !in[0] || !recorder->write(in, count))
            ++dropouts;
        else
            recorded += count;
    }
    int at = frame.load();
    float highest = 0;
    for (int offset = 0; offset < count;) {
        const int end = cycleEnd ? cycleEnd : mix->length + mix->latency;
        if (at >= end && !recorder) {
            if (loop)
                at = cycleStart;
            else {
                running = false;
                at = 0;
                break;
            }
        }
        const int n = std::min({block, count - offset, recorder ? maxFrames - at : end - at});
        if (n <= 0) {
            running = false;
            break;
        }
        mix->process(scratch, at, n);
        if (mix->fault) {
            running = false;
            break;
        }
        if (click) {
            const float v = metronome.add(scratch, at - mix->latency, n, tempo);
            auto prev = clickPeak.load();
            while (v > prev && !clickPeak.compare_exchange_weak(prev, v)) {
            }
        }
        for (int ch = 0; ch < std::min(outputs, 2); ++ch) {
            if (!out[ch])
                continue;
            const auto* samples = scratch.getReadPointer(ch);
            juce::FloatVectorOperations::clip(out[ch] + offset, samples, -1.0f, 1.0f, n);
            highest = std::max(highest, scratch.getMagnitude(ch, 0, n));
        }
        at += n;
        offset += n;
    }
    frame = at;
    auto seen = peak.load();
    while (highest > seen && !peak.compare_exchange_weak(seen, highest)) {
    }
}

// Explicit test-only device. Never requested by the installed application.
void Player::advanceTestClock() {
    const auto now = juce::Time::getMillisecondCounterHiRes();
    int n = std::min(rate * 2, juce::roundToInt((now - lastTick) * rate / 1000));
    lastTick = now;
    while (n > 0 && (running || (auditionSample && auditionAt < auditionSample->getNumSamples()))) {
        const int count = std::min(block, n);
        for (int i = 0; i < count; ++i)
            testInput.setSample(0, i, .18f * std::sin(float(tau * 220 * (recorded + i) / rate)));
        Audio dest(2, count);
        audioDeviceIOCallbackWithContext(testInput.getArrayOfReadPointers(), 1,
                                         dest.getArrayOfWritePointers(), 2, count, {});
        n -= count;
    }
}
var Player::status() {
    if (testMode)
        advanceTestClock();
    return object({{"playing", running.load()},
                   {"frame", frame.load()},
                   {"recording", recorder != nullptr},
                   {"loop", loop.load()},
                   {"cycleStart", cycleStart},
                   {"cycleEnd", cycleEnd},
                   {"click", click.load()},
                   {"inputPeak", double(inputPeak.exchange(0))},
                   {"clickPeak", double(clickPeak.exchange(0))},
                   {"peak", double(peak.exchange(0))},
                   {"dropouts", dropouts.load()},
                   {"fault", mix && mix->fault.load()},
                   {"ready", ready.load()}});
}
} // namespace otd
