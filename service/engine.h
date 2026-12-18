#pragma once
#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <cstring>

namespace prism {
using Byte = std::uint8_t;
using Frame = std::array<Byte, 512>;
using Report = std::array<Byte, 65>; // Windows includes the zero report ID.
enum Effect : Byte { Flow, Pulse, Orbit, Ripple, Sparkle };

// Local, fixed-size message from companion.cjs. Key positions, direction and
// palette are resolved once in Prism. A background tick allocates no memory.
struct Key { double id, position, seed; };
struct Config {
    std::uint16_t pid;
    Byte effect, count, playing, indexed, reconnect, reserved;
    Byte palette[8][3];
    double clock, timestamp, rate, brightness, power;
    Key keys[81];
    char16_t serial[128];

    bool valid() const {
        if (!pid) return true; // idle tray, no HID access
        if ((pid != 0x8009 && pid != 0x800a) || effect > Sparkle || count < 2 || count > 8 ||
            !(std::abs(clock) <= 1e12) || !(timestamp >= 0 && timestamp <= 1e15) || !(std::abs(rate) <= 0.326) ||
            !(brightness >= 0 && brightness <= 1) || !(power >= 1 && power <= 2.81) || serial[127])
            return false;
        bool used[128]{};
        for (const auto& k : keys) {
            if (!(k.id >= 1 && k.id <= 127) || Byte(k.id) != k.id || used[Byte(k.id)] ||
                !(std::abs(k.position) <= 10) || !(k.seed >= 0 && k.seed < 1)) return false;
            used[Byte(k.id)] = true;
        }
        return true;
    }

    Frame render(double seconds, bool byIndex) const {
        constexpr double tau = 6.283185307179586;
        const double t = seconds * rate;
        double gain = brightness;
        if (effect == Pulse) gain *= 0.12 + 0.88 * (0.5 + 0.5 * std::cos(t * tau));
        Frame frame{};
        int slot = 0;
        for (const auto& k : keys) {
            auto* row = frame.data() + (byIndex ? int(k.id) : slot++) * 4;
            row[0] = Byte(k.id);
            double g = gain;
            if (effect == Sparkle) {
                double a = 0.5 + 0.5 * std::cos((k.seed + t * (1 + k.seed)) * tau);
                g *= 0.06 + 0.94 * a * a * a * a * a;
            }
            const double z = k.position - t;
            const double v = (z - std::floor(z)) * count;
            const int i = int(v) % count;
            auto& a = palette[i];
            auto& b = palette[(i + 1) % count];
            for (int c = 0; c < 3; c++)
                row[c + 1] = Byte(std::round((a[c] + (b[c] - a[c]) * (v - std::floor(v))) * g));
            const int peak = std::max({row[1], row[2], row[3]});
            if (power != 1 && peak)
                for (int c = 1; c <= 3; c++)
                    row[c] = Byte(std::round(peak * std::pow(double(row[c]) / peak, power)));
        }
        return frame;
    }
};
static_assert(sizeof(Config) == 2272, "Unexpected tray configuration layout");

enum class Result { confirmed, missed, disconnected, stopped };

// Only the two volatile FF13 operations are supported. Always finish the
// current transaction before yielding the device to the editor.
struct Stream {
    bool indexed = false, slow = false;
    unsigned misses = 0, commitMisses = 0, stable = 0, confirmed = 0, drops = 0;
    Report reply{};

    template<class Device>
    Result control(Device& device, Byte op, int delay) {
        Report command{0, 4, op};
        if (op == 32) command[9] = 8;
        if (!device.send(command)) return Result::disconnected;
        bool busy = false;
        for (int ms : {delay, 6, 12, 18}) {
            device.wait(ms);
            reply.fill(0);
            if (!device.receive(reply)) return Result::disconnected;
            if (reply[1] != 4 || reply[2] != op) continue;
            if (reply[4] == 1) return Result::confirmed;
            if (reply[4] == 255) {
                if (busy) break;
                busy = true;
            }
        }
        return Result::missed;
    }

    template<class Device>
    Result sendFrame(Device& device, const Frame& frame) {
        const bool cautious = slow || misses;
        const int delay = cautious ? 12 : 5;
        device.wait(delay);
        Result result = control(device, 32, delay);
        if (result == Result::missed && reply[1] == 4 && reply[2] == 32 && reply[3] == 0 && reply[4] == 255) {
            device.wait(12);
            result = control(device, 32, delay);
        }
        if (result == Result::confirmed) {
            for (int at = 0; at < 512; at += 64) {
                Report data{};
                std::memcpy(data.data() + 1, frame.data() + at, 64);
                if (!device.send(data)) return Result::disconnected;
                device.wait(cautious ? 5 : 2);
            }
            result = control(device, 2, delay);
            if (result == Result::confirmed) {
                if (misses) {
                    if (misses >= 2) slow = true;
                    stable = 0;
                } else if (slow && ++stable >= 30) slow = false;
                misses = commitMisses = 0;
                ++confirmed;
                return result;
            }
            if (result == Result::missed && ++commitMisses == 2) indexed = !indexed;
        }
        if (result == Result::disconnected) return result;
        ++drops;
        return ++misses >= 7 ? Result::stopped : Result::missed;
    }
};
}
