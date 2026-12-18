#include "engine.h"
#include <cassert>
#include <cstdio>
#include <vector>
#ifdef _WIN32
#include <fcntl.h>
#include <io.h>
#endif

using namespace prism;

struct Fake {
    std::vector<Report> sent;
    std::vector<double> waits;
    int busy = 0;
    bool refuse = false;
    bool unplug = false;
    bool send(Report& data) {
        sent.push_back(data);
        return !unplug;
    }
    bool receive(Report& data) {
        data = sent.back();
        if (busy > 0) {
            --busy;
            data[4] = 255;
        } else data[4] = refuse && data[2] == 2 ? 0 : 1;
        return true;
    }
    void wait(double ms) { waits.push_back(ms); }
};

void protocol(const Frame& frame) {
    Fake device;
    Stream stream;
    assert(stream.sendFrame(device, frame) == Result::confirmed);
    assert(device.sent.size() == 10);
    Report start{0, 4, 32}, commit{0, 4, 2};
    start[9] = 8;
    assert(device.sent.front() == start && device.sent.back() == commit);
    for (int i = 0; i < 8; ++i) {
        const auto& p = device.sent[i + 1];
        assert(p[0] == 0 && std::memcmp(p.data() + 1, frame.data() + i * 64, 64) == 0);
    }
    assert(device.waits == std::vector<double>({5, 5, 2, 2, 2, 2, 2, 2, 2, 2, 5}));
    device.busy = 2;
    assert(stream.sendFrame(device, frame) == Result::confirmed && device.sent.size() == 21);
    device.refuse = true;
    for (int i = 0; i < 2; ++i) assert(stream.sendFrame(device, frame) == Result::missed);
    assert(stream.indexed && stream.drops == 2);
    device.refuse = false;
    assert(stream.sendFrame(device, frame) == Result::confirmed && stream.slow);
    for (int i = 0; i < 30; ++i) assert(stream.sendFrame(device, frame) == Result::confirmed);
    assert(!stream.slow && stream.misses == 0);
    device.refuse = true;
    for (int i = 0; i < 6; ++i) assert(stream.sendFrame(device, frame) == Result::missed);
    assert(stream.sendFrame(device, frame) == Result::stopped);
    device.unplug = true;
    assert(stream.sendFrame(device, frame) == Result::disconnected);
}

int main() {
#ifdef _WIN32
    _setmode(_fileno(stdin), _O_BINARY);
#endif
    Config config{};
    assert(config.valid());
    int count = 0;
    while (std::fread(&config, sizeof(config), 1, stdin)) {
        Frame expected{};
        if (!config.valid() || !config.pid || !std::fread(expected.data(), expected.size(), 1, stdin)) return 1;
        const auto rendered = config.render(config.clock, config.indexed != 0);
        for (size_t i = 0; i < expected.size(); ++i) {
            if (rendered[i] != expected[i]) {
                std::fprintf(stderr, "Frame %d, byte %zu: got %u expected %u\n", count, i, rendered[i], expected[i]);
                return 1;
            }
        }
        if (!count++) protocol(rendered);
    }
    config.keys[0].id = 128;
    assert(!config.valid());
    std::printf("PASS %d FF13 frames and USB retry, recovery and stop checks\n", count);
    return count ? 0 : 1;
}
