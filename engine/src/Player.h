#pragma once
#include "Metronome.h"
#include "Mixer.h"

namespace otd {
// Session control lives on the JUCE message thread. The device owns the audio clock.
class Player final : private juce::AudioIODeviceCallback {
  public:
    explicit Player(bool testMode);
    ~Player() override;
    var configure(const var& request);
    var load(const var& project);
    var transport(const var& request);
    void levels(const var& channels);
    var status();
    var audition(const var& request);
    var startRecording(const String& dest);
    var stopRecording();

  private:
    void audioDeviceIOCallbackWithContext(const float* const*, int, float* const*, int, int,
                                          const juce::AudioIODeviceCallbackContext&) override;
    void audioDeviceAboutToStart(juce::AudioIODevice*) override;
    void audioDeviceStopped() override;
    void advanceTestClock();
    var devices();
    void open(bool input);
    juce::AudioDeviceManager manager;
    juce::TimeSliceThread disk{"Recording writer"};
    using Recorder = juce::AudioFormatWriter::ThreadedWriter;
    std::unique_ptr<Recorder> recorder;
    SourceCache sources;
    std::unique_ptr<Mixer> mix;
    Metronome metronome;
    double tempo = 96;
    String projectId;
    int cycleStart = 0, cycleEnd = 0;
    std::atomic<bool> click{false};
    std::atomic<float> inputPeak{0}, clickPeak{0};
    Sample auditionSample;
    int auditionAt = 0;
    Audio scratch{2, block}, testInput{1, block};
    bool testMode;
    String outputName, inputName;
    int bufferSize = 256, recordStart = 0;
    std::atomic<bool> running{false}, loop{false}, ready{false};
    std::atomic<int> frame{0}, dropouts{0}, recorded{0};
    std::atomic<float> peak{0};
    double lastTick = 0;
};
} // namespace otd
