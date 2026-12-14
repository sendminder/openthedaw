#include <juce_audio_processors/juce_audio_processors.h>

// A real, local VST3 used only by integration tests. No system plug-in installation.
class TestGain final : public juce::AudioProcessor {
  public:
    TestGain()
        : AudioProcessor(BusesProperties()
                             .withInput("Input", juce::AudioChannelSet::stereo(), true)
                             .withOutput("Output", juce::AudioChannelSet::stereo(), true)) {
        addParameter(gain = new juce::AudioParameterFloat({"gain", 1}, "Gain", -24.0f, 0.0f, -6.0f));
    }

    const juce::String getName() const override {
        return "OTD Test Gain";
    }
    void prepareToPlay(double, int) override {}
    void releaseResources() override {}
    void processBlock(juce::AudioBuffer<float>& audio, juce::MidiBuffer&) override {
        audio.applyGain(juce::Decibels::decibelsToGain(gain->get()));
    }
    bool hasEditor() const override {
        return false;
    }
    juce::AudioProcessorEditor* createEditor() override {
        return nullptr;
    }
    bool acceptsMidi() const override {
        return false;
    }
    bool producesMidi() const override {
        return false;
    }
    double getTailLengthSeconds() const override {
        return 0;
    }
    int getNumPrograms() override {
        return 1;
    }
    int getCurrentProgram() override {
        return 0;
    }
    void setCurrentProgram(int) override {}
    const juce::String getProgramName(int) override {
        return {};
    }
    void changeProgramName(int, const juce::String&) override {}
    void getStateInformation(juce::MemoryBlock& data) override {
        juce::MemoryOutputStream(data, false).writeFloat(gain->get());
    }
    void setStateInformation(const void* data, int bytes) override {
        if (bytes >= 4)
            *gain = juce::MemoryInputStream(data, (size_t)bytes, false).readFloat();
    }

  private:
    juce::AudioParameterFloat* gain;
};
juce::AudioProcessor* JUCE_CALLTYPE createPluginFilter() {
    return new TestGain();
}
