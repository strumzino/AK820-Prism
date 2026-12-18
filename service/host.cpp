// Per-user Windows tray host. No service registration, elevation, keyboard
// input monitoring, network access, or persistent keyboard commands.
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#define UNICODE
#define _UNICODE
#include <windows.h>
#include <shellapi.h>
#include <cfgmgr32.h>
extern "C" {
#include <hidsdi.h>
}
#include <atomic>
#include <chrono>
#include <memory>
#include <string>
#include <thread>
#include <vector>
#include "engine.h"

namespace {
using namespace prism;
using Clock = std::chrono::steady_clock;
constexpr UINT Tray = WM_APP + 1, Restore = WM_APP + 2, Changed = WM_APP + 3, Status = WM_APP + 4;
enum State { Idle = 1, Packed, Indexed, Unplugged, Failed };
Config config{};
HWND window;
HANDLE stopEvent, arrivalEvent;
NOTIFYICONDATAW icon{};
UINT taskbarCreated;
std::wstring editor;
std::thread worker;
std::atomic<State> state{Idle};
std::atomic<unsigned> frames{0};
bool simulation = false;
bool announced = false;

struct Handle {
    HANDLE value;
    explicit Handle(HANDLE h = nullptr) : value(h) {}
    Handle(const Handle&) = delete;
    ~Handle() { if (value && value != INVALID_HANDLE_VALUE) CloseHandle(value); }
};

bool matches(HANDLE file) {
    HIDD_ATTRIBUTES attrs{};
    attrs.Size = sizeof(attrs);
    if (!HidD_GetAttributes(file, &attrs) || attrs.VendorID != 0x0c45 || attrs.ProductID != config.pid)
        return false;
    PHIDP_PREPARSED_DATA raw = nullptr;
    if (!HidD_GetPreparsedData(file, &raw)) return false;
    HIDP_CAPS caps{};
    const auto status = HidP_GetCaps(raw, &caps);
    HidD_FreePreparsedData(raw);
    if (status != HIDP_STATUS_SUCCESS || caps.UsagePage != 0xff13 ||
        caps.Usage != 1 || caps.FeatureReportByteLength != 65) return false;
    if (!config.serial[0]) return true;
    char16_t serial[128]{};
    return HidD_GetSerialNumberString(file, serial, sizeof(serial)) &&
        std::char_traits<char16_t>::compare(serial, config.serial, 128) == 0;
}

// Refuse ambiguous collections. Without a serial, automatic reconnect also
// requires the exact Windows device path seen at the start of this session.
HANDLE openKeyboard(std::wstring& original) {
    GUID guid;
    HidD_GetHidGuid(&guid);
    ULONG length = 0;
    constexpr auto flags = CM_GET_DEVICE_INTERFACE_LIST_PRESENT;
    if (CM_Get_Device_Interface_List_SizeW(&length, &guid, nullptr, flags) != CR_SUCCESS || !length)
        return nullptr;
    std::vector<wchar_t> paths(length + 1);
    if (CM_Get_Device_Interface_ListW(&guid, nullptr, paths.data(), length, flags) != CR_SUCCESS)
        return nullptr;
    std::wstring selected;
    for (auto p = paths.data(); *p; p += wcslen(p) + 1) {
        if (!_wcsnicmp(p, L"\\\\?\\hid#vid_", 12) && _wcsnicmp(p + 12, L"0c45", 4)) continue;
        Handle probe(CreateFileW(p, 0, FILE_SHARE_READ | FILE_SHARE_WRITE, nullptr, OPEN_EXISTING, 0, nullptr));
        if (probe.value == INVALID_HANDLE_VALUE || !matches(probe.value)) continue;
        if (!selected.empty()) return nullptr;
        selected = p;
    }
    if (selected.empty() || (!config.serial[0] && !original.empty() && selected != original))
        return nullptr;
    HANDLE file = CreateFileW(selected.c_str(), GENERIC_READ | GENERIC_WRITE,
        FILE_SHARE_READ | FILE_SHARE_WRITE, nullptr, OPEN_EXISTING, 0, nullptr);
    if (file == INVALID_HANDLE_VALUE) return nullptr;
    if (!matches(file)) {
        CloseHandle(file);
        return nullptr;
    }
    original = selected;
    return file;
}

struct Device {
    Handle file;
    Handle timer{CreateWaitableTimerExW(nullptr, nullptr, 2, SYNCHRONIZE | TIMER_MODIFY_STATE)};
    Report last{};
    explicit Device(HANDLE h) : file(h) {}
    bool send(Report& report) {
        if (simulation) { last = report; return true; }
        return HidD_SetFeature(file.value, report.data(), DWORD(report.size())) != 0;
    }
    bool receive(Report& report) {
        if (simulation) { report = last; report[4] = 1; return true; }
        return HidD_GetFeature(file.value, report.data(), DWORD(report.size())) != 0;
    }
    void wait(double ms) {
        LARGE_INTEGER due{};
        due.QuadPart = -LONGLONG(std::ceil(ms * 10000));
        if (timer.value && SetWaitableTimer(timer.value, &due, 0, nullptr, nullptr, FALSE))
            WaitForSingleObject(timer.value, INFINITE);
        else Sleep(DWORD(std::ceil(ms)));
    }
};

void update(State next) {
    if (state.exchange(next) != next) PostMessageW(window, Changed, 0, 0);
}

void stream() {
    using namespace std::chrono;
    const auto start = Clock::now();
    const double elapsed = duration<double>(system_clock::now().time_since_epoch()).count() - config.timestamp / 1000;
    const double initial = config.clock + (config.playing ? std::max(0.0, elapsed) : 0);
    std::wstring original;
    Stream sender;
    sender.indexed = config.indexed != 0;
    const HANDLE events[] = {stopEvent, arrivalEvent};
    for (;;) {
        {
            Device device(simulation ? nullptr : openKeyboard(original));
            if (device.file.value || simulation) {
                sender.commitMisses = sender.misses = 0;
                while (WaitForSingleObject(stopEvent, 0) == WAIT_TIMEOUT) {
                    const auto begin = Clock::now();
                    const double seconds = initial + (config.playing ? duration<double>(begin - start).count() : 0);
                    auto result = sender.sendFrame(device, config.render(seconds, sender.indexed));
                    if (result == Result::disconnected) break;
                    if (result == Result::stopped) { update(Failed); return; }
                    if (result == Result::missed) {
                        constexpr DWORD backoff[] = {0, 25, 60, 140, 290, 550, 1000};
                        if (WaitForSingleObject(stopEvent, backoff[sender.misses]) == WAIT_OBJECT_0) return;
                    } else {
                        frames = sender.confirmed;
                        update(sender.indexed ? Indexed : Packed);
                        const double took = duration<double, std::milli>(Clock::now() - begin).count();
                        device.wait(std::max(5.0, 50.0 - took));
                    }
                }
            }
        }
        if (WaitForSingleObject(stopEvent, 0) != WAIT_TIMEOUT) return;
        update(Unplugged);
        if (!frames || !config.reconnect ||
            WaitForMultipleObjects(2, events, FALSE, INFINITE) != WAIT_OBJECT_0 + 1) return;
    }
}

void shutdown() {
    SetEvent(stopEvent);
    if (worker.joinable()) worker.join();
    Shell_NotifyIconW(NIM_DELETE, &icon);
}

void openEditor() {
    if (!simulation && INT_PTR(ShellExecuteW(nullptr, L"open", editor.c_str(), nullptr, nullptr, SW_SHOWNORMAL)) <= 32)
        MessageBoxW(window, L"Could not open Prism.exe. Reopen it from your Prism folder.", L"Prism", MB_OK);
}

void describe() {
    const auto mode = state.load();
    const wchar_t* tip = mode == Idle ? L"Prism" :
        mode == Unplugged ? (config.reconnect ? L"Prism - waiting for keyboard" : L"Prism - keyboard disconnected") :
        mode == Failed ? L"Prism - Live stopped after missed frames" : L"Prism - Live lighting";
    lstrcpynW(icon.szTip, tip, ARRAYSIZE(icon.szTip));
}

void announce() {
    describe();
    if (!announced) {
        if (state == Failed || state == Unplugged || (!Shell_NotifyIconW(NIM_ADD, &icon) && !simulation)) {
            PostQuitMessage(1);
            return;
        }
        announced = true;
        DWORD n = 0;
        if (!WriteFile(GetStdHandle(STD_OUTPUT_HANDLE), "READY\n", 6, &n, nullptr) || n != 6)
            PostQuitMessage(1);
    } else {
        Shell_NotifyIconW(NIM_MODIFY, &icon);
    }
}

LRESULT CALLBACK dispatch(HWND hwnd, UINT message, WPARAM w, LPARAM l) {
    if (message == taskbarCreated && taskbarCreated && announced) Shell_NotifyIconW(NIM_ADD, &icon);
    switch (message) {
    case Changed:
        announce();
        return 0;
    case WM_DEVICECHANGE:
        if (config.reconnect && state == Unplugged) SetTimer(hwnd, 1, 900, nullptr);
        return 0;
    case WM_TIMER:
        if (w == 1) {
            KillTimer(hwnd, 1);
            if (state == Unplugged) SetEvent(arrivalEvent);
        }
        return 0;
    case Tray:
        if (l == WM_LBUTTONUP) openEditor();
        if (l == WM_RBUTTONUP) {
            HMENU menu = CreatePopupMenu();
            AppendMenuW(menu, MF_STRING | MF_GRAYED, 0, icon.szTip);
            AppendMenuW(menu, MF_SEPARATOR, 0, nullptr);
            AppendMenuW(menu, MF_STRING, 1, L"Open Prism");
            AppendMenuW(menu, MF_STRING, 2, L"Quit Prism");
            POINT point;
            GetCursorPos(&point);
            SetForegroundWindow(hwnd);
            int item = TrackPopupMenu(menu, TPM_RETURNCMD | TPM_RIGHTBUTTON, point.x, point.y, 0, hwnd, nullptr);
            DestroyMenu(menu);
            if (item == 1) openEditor();
            if (item == 2) PostQuitMessage(0);
        }
        return 0;
    case Restore:
        // Reply only after the final USB transaction and handle close.
        shutdown();
        PostQuitMessage(0);
        [[fallthrough]];
    case Status:
        return LRESULT(frames.load()) * 8 + state.load();
    case WM_CLOSE:
        PostQuitMessage(0);
        return 0;
    }
    return DefWindowProcW(hwnd, message, w, l);
}
}

int WINAPI WinMain(HINSTANCE instance, HINSTANCE, LPSTR, int) {
    int argc = 0;
    auto argv = CommandLineToArgvW(GetCommandLineW(), &argc);
    if (!argv || argc != 4) return 1;
    const std::wstring title = argv[1];
    simulation = wcscmp(argv[3], L"simulate") == 0;
    Handle parent(OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, wcstoul(argv[2], nullptr, 10)));
    LocalFree(argv);
    wchar_t name[32768];
    DWORD length = ARRAYSIZE(name);
    if (!parent.value || !QueryFullProcessImageNameW(parent.value, 0, name, &length)) return 1;
    editor = name;
    DWORD count = 0;
    while (count < sizeof(config)) {
        DWORD n = 0;
        if (!ReadFile(GetStdHandle(STD_INPUT_HANDLE), reinterpret_cast<Byte*>(&config) + count,
                      DWORD(sizeof(config)) - count, &n, nullptr) || !n) return 1;
        count += n;
    }
    if (!config.valid()) return 1;

    WNDCLASSW cls{};
    cls.lpfnWndProc = dispatch;
    cls.hInstance = instance;
    cls.lpszClassName = L"PrismLightingHost";
    if (!RegisterClassW(&cls)) return 1;
    taskbarCreated = RegisterWindowMessageW(L"TaskbarCreated");
    window = CreateWindowW(cls.lpszClassName, title.c_str(), WS_OVERLAPPED, 0, 0, 0, 0,
                           nullptr, nullptr, instance, nullptr);
    stopEvent = CreateEventW(nullptr, TRUE, FALSE, nullptr);
    arrivalEvent = CreateEventW(nullptr, FALSE, FALSE, nullptr);
    if (!window || !stopEvent || !arrivalEvent) return 1;
    icon.cbSize = sizeof(icon);
    icon.hWnd = window;
    icon.uID = 1;
    icon.uFlags = NIF_MESSAGE | NIF_ICON | NIF_TIP;
    icon.uCallbackMessage = Tray;
    icon.hIcon = ExtractIconW(instance, editor.c_str(), 0);
    if (UINT_PTR(icon.hIcon) <= 1) icon.hIcon = LoadIconW(nullptr, IDI_APPLICATION);
    if (config.pid) worker = std::thread(stream);
    else announce();
    MSG msg{};
    while (GetMessageW(&msg, nullptr, 0, 0) > 0) {
        TranslateMessage(&msg);
        DispatchMessageW(&msg);
    }
    shutdown();
    return int(msg.wParam);
}
