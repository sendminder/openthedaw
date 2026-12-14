#include "Media.h"
#include <deque>

namespace otd {
std::unique_ptr<juce::AudioFormatWriter> writer(const File& file, int channels, bool floatingPoint) {
    require(!file.exists(), "Output path already exists");
    std::unique_ptr<juce::OutputStream> stream = file.createOutputStream();
    require(stream != nullptr, "Cannot create WAV output");
    auto options =
        juce::AudioFormatWriterOptions{}.withSampleRate(rate).withNumChannels(channels).withBitsPerSample(24);
    if (floatingPoint)
        options = options.withBitsPerSample(32).withSampleFormat(
            juce::AudioFormatWriterOptions::SampleFormat::floatingPoint);
    auto result = juce::WavAudioFormat{}.createWriterFor(stream, options);
    require(result != nullptr, "Cannot open WAV writer");
    return result;
}

Sample decode(const File& file) {
    juce::AudioFormatManager formats;
    formats.registerBasicFormats();
    std::unique_ptr<juce::AudioFormatReader> reader(formats.createReaderFor(file));
    require(reader != nullptr, "Unsupported audio or missing file: " + file.getFileName());
    require(reader->numChannels >= 1 && reader->numChannels <= 2, "Use a mono or stereo audio file");
    require(reader->sampleRate >= 8000 && reader->sampleRate <= 384000, "Unsupported sample rate");
    const double ratio = reader->sampleRate / rate;
    require(reader->lengthInSamples > 0 && reader->lengthInSamples <= maxFrames &&
                reader->lengthInSamples / ratio <= maxFrames,
            "Audio too large for in-memory decoding");
    const int sourceFrames = static_cast<int>(reader->lengthInSamples);
    const int count = std::max(1, juce::roundToInt(sourceFrames / ratio));
    auto source = std::make_shared<Audio>(static_cast<int>(reader->numChannels), sourceFrames);
    require(reader->read(source.get(), 0, sourceFrames, 0, true, true), "Audio decode failed");
    for (int c = 0; c < source->getNumChannels(); ++c) {
        const auto* data = source->getReadPointer(c);
        for (int i = 0; i < sourceFrames; ++i)
            require(std::isfinite(data[i]), "Invalid audio sample");
    }
    if (sourceFrames == count)
        return source;
    auto result = std::make_shared<Audio>(source->getNumChannels(), count);
    for (int c = 0; c < source->getNumChannels(); ++c) {
        juce::WindowedSincInterpolator sinc;
        const int latency = juce::roundToInt(sinc.getBaseLatency() / ratio);
        std::vector<float> tmp(static_cast<size_t>(count + latency));
        sinc.process(ratio, source->getReadPointer(c), tmp.data(), count + latency, sourceFrames, 0);
        result->copyFrom(c, 0, tmp.data() + latency, count);
    }
    return result;
}

var convert(const var& request) {
    auto b = decode(File(request["path"].toString()));
    auto out = writer(File(request["dest"].toString()), b->getNumChannels());
    require(out->writeFromAudioSampleBuffer(*b, 0, b->getNumSamples()), "WAV conversion failed");
    return object({{"frames", b->getNumSamples()}, {"channels", b->getNumChannels()}});
}

var peaks(const Audio& audio) {
    const int count = audio.getNumSamples(), columns = std::min(1536, count);
    Array<var> result;
    result.ensureStorageAllocated(columns);
    for (int x = 0; x < columns; ++x) {
        const int start = static_cast<int>(int64_t(x) * count / columns);
        const int end = static_cast<int>(int64_t(x + 1) * count / columns);
        result.add(juce::roundToInt(10000.0f * std::min(1.0f, audio.getMagnitude(start, end - start))));
    }
    return result;
}

var midiImport(const File& file) {
    juce::MidiFile mf;
    juce::FileInputStream stream(file);
    int type = 0;
    require(stream.openedOk() && file.getSize() <= 8 * 1024 * 1024 && mf.readFrom(stream, false, &type),
            "Invalid MIDI file");
    require(type != 2 && mf.getTimeFormat() > 0, "Only PPQ MIDI files of type 0 and 1 are supported");
    const double ratio = static_cast<double>(ppq) / mf.getTimeFormat();
    Array<var> tracks;
    for (int i = 0; i < mf.getNumTracks(); ++i) {
        auto* track = mf.getTrack(i);
        String title;
        std::map<int, Array<var>> channels;
        // SMF has no note IDs. Pair equal-pitch retriggers FIFO instead of truncating
        // the first note at the next note-on (JUCE updateMatchedPairs behaviour).
        std::map<std::pair<int, int>, std::deque<juce::MidiMessage>> held;
        for (const auto* event : *track) {
            auto& m = event->message;
            if (m.isTrackNameEvent())
                title = m.getTextFromTextMetaEvent().trim().substring(0, 88);
            if (!m.isNoteOnOrOff())
                continue;
            auto& list = held[{m.getChannel(), m.getNoteNumber()}];
            if (m.isNoteOn()) {
                list.push_back(m);
                continue;
            }
            if (list.empty())
                continue;
            auto begin = list.front();
            list.pop_front();
            double on = begin.getTimeStamp() * ratio, off = m.getTimeStamp() * ratio;
            require(on >= 0 && off <= 4096 * ppq * 4, "MIDI note exceeds timeline");
            const int start = static_cast<int>(std::llround(on));
            auto& notes = channels[m.getChannel()];
            require(notes.size() < 16384, "MIDI track has more than 16384 notes");
            notes.add(object({{"pitch", m.getNoteNumber()},
                              {"velocity", int(begin.getVelocity())},
                              {"tick", start},
                              {"lengthTicks", std::max(1, static_cast<int>(std::llround(off)) - start)}}));
        }
        for (const auto& [channel, notes] : channels) {
            String name = title.isNotEmpty() ? title : file.getFileNameWithoutExtension().substring(0, 88);
            if (channels.size() > 1)
                name += " " + String(channel);
            tracks.add(
                object({{"name", name}, {"kind", channel == 10 ? "drums" : "keys"}, {"notes", notes}}));
            require(tracks.size() <= 64, "Too many MIDI tracks");
        }
    }
    require(!tracks.isEmpty(), "MIDI file contains no playable notes");
    return tracks;
}

void midiExport(const var& project, const File& dest, const String& only) {
    juce::MidiFile mf;
    mf.setTicksPerQuarterNote(ppq);
    juce::MidiMessageSequence conductor;
    conductor.addEvent(
        juce::MidiMessage::tempoMetaEvent(juce::roundToInt(60000000.0 / double(project["bpm"]))));
    conductor.addEvent(juce::MidiMessage::timeSignatureMetaEvent(4, 4));
    mf.addTrack(conductor);
    int channel = 1;
    for (const auto& track : items(project["tracks"])) {
        if (only.isNotEmpty() && track["id"].toString() != only)
            continue;
        juce::MidiMessageSequence notes;
        for (const auto& clip : items(track["clips"])) {
            if (clip["type"].toString() != "pattern")
                continue;
            const int ch = clip["instrument"].toString() == "drums" ? 10 : channel;
            for (const auto& n : items(clip["notes"])) {
                const int start = int(clip["tick"]) + int(n["tick"]);
                notes.addEvent(
                    juce::MidiMessage::noteOn(ch, n["pitch"], static_cast<juce::uint8>(int(n["velocity"]))),
                    start);
                notes.addEvent(juce::MidiMessage::noteOff(ch, n["pitch"]), start + int(n["lengthTicks"]));
            }
        }
        if (!notes.getNumEvents())
            continue;
        notes.addEvent(juce::MidiMessage::textMetaEvent(3, track["name"].toString()));
        notes.sort();
        mf.addTrack(notes);
        if (++channel == 10)
            ++channel;
        if (channel > 16)
            channel = 1;
    }
    require(mf.getNumTracks() > 1, "No notes selected for MIDI export");
    require(!dest.exists(), "Output path already exists");
    juce::FileOutputStream stream(dest);
    require(stream.openedOk() && mf.writeTo(stream, 1), "Cannot write MIDI");
}
} // namespace otd
