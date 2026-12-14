#include "Effects.h"

namespace otd {
namespace {
using Plugin = std::unique_ptr<juce::AudioPluginInstance>;
using Format = juce::VST3PluginFormatHeadless;

Plugin create(Format& format, const juce::PluginDescription& desc) {
    String error;
    auto plugin = format.createInstanceFromDescription(desc, rate, block, error);
    require(plugin != nullptr, desc.name + " cannot be loaded. " + error);
    auto layout = plugin->getBusesLayout();
    require(!desc.isInstrument && !layout.inputBuses.isEmpty() && !layout.outputBuses.isEmpty(),
            "Only stereo VST3 effects are supported");
    for (auto* buses : {&layout.inputBuses, &layout.outputBuses}) {
        for (auto& bus : *buses)
            bus = juce::AudioChannelSet::disabled();
        buses->set(0, juce::AudioChannelSet::stereo());
    }
    require(plugin->setBusesLayout(layout), "Plugin does not support a stereo insert");
    return plugin;
}

String parameterKey(juce::AudioPluginInstance& instance, int index) {
    if (auto* parameter = instance.getHostedParameter(index))
        return "p" + parameter->getParameterID();
    return "index" + String(index);
}

class Vst final : public Effect {
    Format format;
    Plugin plugin;
    juce::MidiBuffer midi;

  public:
    explicit Vst(const var& fx, bool offline) {
        auto xml = juce::parseXML(fx["description"].toString());
        juce::PluginDescription desc;
        require(xml && desc.loadFromXml(*xml), "Invalid plugin description");
        plugin = create(format, desc);
        plugin->setNonRealtime(offline);
        plugin->setRateAndBufferSizeDetails(rate, block);
        if (fx["statePath"].toString().isNotEmpty()) {
            File path(fx["statePath"].toString());
            juce::MemoryBlock data;
            require(path.getSize() <= 16 * 1024 * 1024 && path.loadFileAsData(data),
                    "Missing or oversized VST3 state");
            plugin->setStateInformation(data.getData(), static_cast<int>(data.getSize()));
        }
        const auto& controls = plugin->getParameters();
        const auto& params = fx["params"];
        for (int i = 0; i < controls.size(); ++i) {
            const auto key = juce::Identifier(parameterKey(*plugin, i));
            if (params.hasProperty(key))
                controls[i]->setValueNotifyingHost(static_cast<float>(params[key]));
        }
        plugin->prepareToPlay(rate, block);
        midi.ensureSize(2048);
    }
    ~Vst() override {
        plugin->releaseResources();
    }
    void process(Audio& a, int n, int) noexcept override {
        Audio view(a.getArrayOfWritePointers(), 2, n);
        midi.clear();
        plugin->processBlock(view, midi);
    }
    void reset() override {
        plugin->reset();
    }
    int latency() const override {
        return plugin->getLatencySamples();
    }
    String snapshot() override {
        juce::MemoryBlock data;
        plugin->getStateInformation(data);
        require(data.getSize() <= 16 * 1024 * 1024, "Plugin state is larger than 16 MiB");
        return juce::Base64::toBase64(data.getData(), data.getSize());
    }
};
} // namespace

std::unique_ptr<Effect> hostVst(const var& fx, bool offline) {
    return std::make_unique<Vst>(fx, offline);
}

var scanVst(const String& file) {
    Format format;
    juce::OwnedArray<juce::PluginDescription> descs;
    format.findAllTypesForFile(descs, file);
    Array<var> scanned;
    String lastError;
    for (auto* desc : descs) {
        if (desc->isInstrument)
            continue;
        try {
            auto plugin = create(format, *desc);
            Array<var> params;
            const auto& controls = plugin->getParameters();
            require(controls.size() <= 4096, "VST3 has too many controls");
            for (int i = 0; i < controls.size(); ++i) {
                auto* p = controls[i];
                if (p == plugin->getBypassParameter() || !p->isAutomatable())
                    continue;
                params.add(object({{"name", p->getName(64)},
                                   {"id", parameterKey(*plugin, i)},
                                   {"unit", p->getLabel()},
                                   {"value", double(p->getValue())}}));
            }
            scanned.add(object({{"name", desc->name},
                                {"vendor", desc->manufacturerName},
                                {"version", desc->version},
                                {"uid", desc->uniqueId},
                                {"controls", params},
                                {"description", desc->createXml()->toString()}}));
        } catch (const std::exception& e) {
            lastError = String(e.what());
        }
    }
    require(!scanned.isEmpty(), "No compatible stereo VST3 effects. " + lastError);
    return scanned;
}
} // namespace otd
