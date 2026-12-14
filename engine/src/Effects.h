#pragma once
#include "Common.h"

namespace otd {
struct Effect {
    virtual ~Effect() = default;
    int inputLatency = 0;
    virtual void process(Audio&, int count, int frame) noexcept = 0;
    virtual void reset() = 0;
    virtual int latency() const {
        return 0;
    }
    virtual String snapshot() {
        return {};
    }
};
std::unique_ptr<Effect> makeBuiltin(const String& type, const var& params, double bpm);
std::unique_ptr<Effect> hostVst(const var& fx, bool offline);
var scanVst(const String& file);
} // namespace otd
