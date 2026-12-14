#pragma once
#include "Effects.h"

namespace otd {
// Only the control thread touches the source cache. A live graph owns every buffer it reads.
struct SourceCache {
    struct Entry {
        Sample audio;
        var wave;
    };
    std::map<String, Entry> active;
    void prepare(const var& project);
    var waveforms(const var& project) const;
};

class Mixer {
  public:
    Mixer(const var& project, const SourceCache&, bool offline, const String& stem = {});
    ~Mixer();
    void process(Audio& destination, int position, int count) noexcept;
    void reset();
    void level(const String& channel, double db, double pan);
    var states();
    const int length;
    int latency = 0;
    std::atomic<bool> fault{false};

  private:
    struct Strip;
    std::vector<std::unique_ptr<Strip>> tracks, buses;
    std::unique_ptr<Strip> master;
};

var render(const var& request);
} // namespace otd
