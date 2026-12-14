#include "Media.h"
#include "Player.h"
#include <cstdio>
#include <thread>
#ifdef _WIN32
#include <fcntl.h>
#include <io.h>
#else
#include <unistd.h>
#endif

namespace otd {
namespace {
// Reserve a dedicated protocol descriptor so a plug-in printing to stdout cannot corrupt IPC.
FILE* outputStream() {
#ifdef _WIN32
    _setmode(_fileno(stdin), _O_BINARY);
    const auto fd = _dup(_fileno(stdout));
    _dup2(_fileno(stderr), _fileno(stdout));
    return _fdopen(fd, "wb");
#else
    const int fd = dup(STDOUT_FILENO);
    dup2(STDERR_FILENO, STDOUT_FILENO);
    return fdopen(fd, "wb");
#endif
}
constexpr uint32_t maxPacket = 64 * 1024 * 1024;
bool readPacket(juce::MemoryBlock& data) {
    unsigned char header[4];
    if (fread(header, 1, 4, stdin) != 4)
        return false;
    const uint32_t n = juce::ByteOrder::bigEndianInt(header);
    if (n < 2 || n > maxPacket)
        return false;
    data.setSize(n);
    return fread(data.getData(), 1, n, stdin) == n;
}

void reply(FILE* pipe, const var& result) {
    String s = juce::JSON::toString(result, true, 12);
    if (s.getNumBytesAsUTF8() > maxPacket)
        s = juce::JSON::toString(object({{"id", result["id"]}, {"error", "Response exceeds 64 MiB"}}), true);
    const auto n = static_cast<uint32_t>(s.getNumBytesAsUTF8());
    auto header = juce::ByteOrder::swapIfLittleEndian(n);
    fwrite(&header, 1, 4, pipe);
    fwrite(s.toRawUTF8(), 1, n, pipe);
    fflush(pipe);
}

class Service {
  public:
    explicit Service(bool testMode) : test(testMode) {}
    var handle(const String& method, const var& args) {
        if (method == "ping")
            return object({{"protocol", 2}, {"rate", rate}, {"block", block}});
        if (method == "convert")
            return convert(args);
        if (method == "scan")
            return scanVst(args["path"].toString());
        if (method == "render")
            return render(args);
        if (method == "states") {
            SourceCache cache;
            cache.prepare(args["project"]);
            Mixer mix(args["project"], cache, true);
            return mix.states();
        }
        if (method == "readMidi")
            return midiImport(File(args["path"].toString()));
        if (method == "writeMidi") {
            midiExport(args["project"], File(args["dest"].toString()), args["track"].toString());
            return true;
        }
        if (!player)
            player = std::make_unique<Player>(test);
        if (method == "device")
            return player->configure(args);
        if (method == "load")
            return player->load(args["project"]);
        if (method == "transport")
            return player->transport(args);
        if (method == "audition")
            return player->audition(args);
        if (method == "meter")
            return player->status();
        if (method == "levels") {
            player->levels(args["channels"]);
            return true;
        }
        if (method == "record")
            return player->startRecording(args["dest"].toString());
        if (method == "stopRecording")
            return player->stopRecording();
        throw std::runtime_error("Unknown engine operation");
    }

  private:
    bool test;
    std::unique_ptr<Player> player;
};
} // namespace
} // namespace otd

int main(int argc, char** argv) {
    using namespace otd;
    auto* pipe = outputStream();
    if (!pipe)
        return 2;
    juce::ScopedJuceInitialiser_GUI runtime;
    Service service(argc > 1 && String(argv[1]) == "--test-clock");
    auto* manager = juce::MessageManager::getInstance();
    // Framing runs on a blocking reader. All JUCE configuration, including VST3
    // construction and teardown, remains on the process message thread.
    std::atomic<bool> eof{false};
    std::thread reader([&] {
        juce::MemoryBlock data;
        while (readPacket(data)) {
            const var request = juce::JSON::parse(
                String::fromUTF8(static_cast<const char*>(data.getData()), int(data.getSize())));
            juce::WaitableEvent done;
            if (!juce::MessageManager::callAsync([&, request] {
                    const auto id = request["id"];
                    try {
                        require(request.isObject() && int(request["version"]) == 2,
                                "Unknown engine protocol");
                        auto result = service.handle(request["method"].toString(), request["params"]);
                        reply(pipe, object({{"id", id}, {"result", result}}));
                    } catch (const std::exception& e) {
                        reply(pipe, object({{"id", id}, {"error", String::fromUTF8(e.what())}}));
                    }
                    done.signal();
                }))
                break;
            done.wait();
        }
        eof.store(true);
    });
    // A headless host has no NSApplication. Pump the platform event loop directly.
    while (!eof.load())
        manager->runDispatchLoopUntil(30);
    reader.join();
    fclose(pipe);
    return 0;
}
