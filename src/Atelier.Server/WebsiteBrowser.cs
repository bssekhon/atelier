using System.Collections.Concurrent;
using System.Diagnostics;
using System.Net;
using System.Net.Sockets;
using System.Net.WebSockets;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace Atelier.Server;

/// <summary>Atelier:Website settings.</summary>
public sealed class WebsiteOptions
{
    /// <summary>Off turns the website import off.</summary>
    public bool Enabled { get; set; } = true;
    /// <summary>Chrome, Edge or Chromium. Empty: looked for in the usual places.</summary>
    public string BrowserPath { get; set; } = "";
    /// <summary>Lets the browser open private and local addresses (10.x, 192.168.x, localhost…). Off by default: an import could
    /// otherwise read the server's own network. Turn it on only to import a site on your own network, on a server you trust.</summary>
    public bool AllowPrivateAddresses { get; set; }
    public int MaxPages { get; set; } = 10;
    public int PageTimeoutSeconds { get; set; } = 30;

    public static WebsiteOptions From(IConfiguration config) => config.GetSection("Atelier:Website").Get<WebsiteOptions>() ?? new();
}

/// <summary>
/// Which addresses the import may reach: http(s) only, and (unless allowed) only hosts whose every address is public. The
/// browser checks each request against this, including images, scripts and redirects the page asks for.
/// </summary>
public static class AddressGuard
{
    public static async Task<string?> RefuseAsync(Uri uri, bool allowPrivate, CancellationToken ct)
    {
        if (uri.Scheme is not ("http" or "https")) return "Only http and https addresses can be imported.";
        if (!string.IsNullOrEmpty(uri.UserInfo)) return "Addresses with a user name or password can't be imported.";
        if (allowPrivate) return null;
        IPAddress[] ips;
        if (IPAddress.TryParse(uri.IdnHost.Trim('[', ']'), out var literal)) ips = [literal];
        else
        {
            if (uri.IdnHost.Equals("localhost", StringComparison.OrdinalIgnoreCase) || uri.IdnHost.EndsWith(".localhost", StringComparison.OrdinalIgnoreCase)
                || uri.IdnHost.EndsWith(".local", StringComparison.OrdinalIgnoreCase) || uri.IdnHost.EndsWith(".internal", StringComparison.OrdinalIgnoreCase) || !uri.IdnHost.Contains('.'))
                return $"{uri.Host} is a local address.";
            try { ips = await Dns.GetHostAddressesAsync(uri.IdnHost, ct); }
            catch (SocketException) { return $"{uri.Host} couldn't be found."; }
        }
        if (ips.Length == 0) return $"{uri.Host} couldn't be found.";
        return ips.Any(IsPrivate) ? $"{uri.Host} is on a private or local network, which imports can't reach." : null;
    }

    public static bool IsPrivate(IPAddress ip)
    {
        if (ip.IsIPv4MappedToIPv6) ip = ip.MapToIPv4();
        if (IPAddress.IsLoopback(ip) || ip.Equals(IPAddress.Any) || ip.Equals(IPAddress.IPv6Any) || ip.Equals(IPAddress.None)) return true;
        if (ip.AddressFamily == AddressFamily.InterNetwork)
        {
            var b = ip.GetAddressBytes();
            return b[0] is 0 or 10 or 127 || b[0] >= 224
                || b[0] == 100 && b[1] >= 64 && b[1] <= 127          // carrier-grade NAT
                || b[0] == 169 && b[1] == 254                          // link-local, cloud metadata
                || b[0] == 172 && b[1] >= 16 && b[1] <= 31
                || b[0] == 192 && b[1] == 168
                || b[0] == 192 && b[1] == 0 && b[2] is 0 or 2
                || b[0] == 198 && (b[1] is 18 or 19 || b[1] == 51 && b[2] == 100)
                || b[0] == 203 && b[1] == 0 && b[2] == 113;
        }
        if (ip.AddressFamily == AddressFamily.InterNetworkV6)
        {
            var b = ip.GetAddressBytes();
            return ip.IsIPv6LinkLocal || ip.IsIPv6SiteLocal || ip.IsIPv6Multicast || (b[0] & 0xFE) == 0xFC || b[0] == 0x20 && b[1] == 0x01 && b[2] == 0x0D && b[3] == 0xB8;
        }
        return true;
    }
}

/// <summary>A browser for one import. Pages are opened, resized, read and photographed through it.</summary>
public interface IWebsiteBrowser : IAsyncDisposable
{
    /// <summary>Opens the address at this width and waits for it to load (lazy images included). Returns the final address.</summary>
    Task<string> OpenAsync(string url, int width, CancellationToken ct);
    /// <summary>Changes the window width of the open page and lets it settle.</summary>
    Task ResizeAsync(int width, CancellationToken ct);
    /// <summary>Runs the capture script on the open page.</summary>
    Task<JsonObject> CaptureAsync(CancellationToken ct);
    /// <summary>A PNG of part of the open page (page coordinates), at twice the size; null if it can't be taken.</summary>
    Task<byte[]?> ShotAsync(double x, double y, double w, double h, CancellationToken ct);
}

public interface IWebsiteBrowserFactory { Task<IWebsiteBrowser> StartAsync(CancellationToken ct); }

/// <summary>
/// Chrome, Edge or Chromium started headless for one import and driven over the DevTools protocol (no extra packages).
/// Every request the page makes goes through <see cref="AddressGuard"/> (Fetch.requestPaused); WebSockets are blocked.
/// The browser gets a fresh, empty profile that's deleted afterwards, so no one's cookies or sign-ins are used.
/// </summary>
public sealed class ChromeBrowserFactory(IConfiguration config, ILogger<ChromeBrowserFactory> log) : IWebsiteBrowserFactory
{
    private static readonly string[] Candidates = OperatingSystem.IsWindows()
        ? [@"C:\Program Files\Google\Chrome\Application\chrome.exe", @"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
           @"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe", @"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
           Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), @"Google\Chrome\Application\chrome.exe")]
        : OperatingSystem.IsMacOS()
            ? ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge", "/Applications/Chromium.app/Contents/MacOS/Chromium"]
            : ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/microsoft-edge", "/snap/bin/chromium"];

    public static string? FindBrowser(string configured) =>
        !string.IsNullOrWhiteSpace(configured) ? (File.Exists(configured) ? configured : null) : Candidates.FirstOrDefault(File.Exists);

    public async Task<IWebsiteBrowser> StartAsync(CancellationToken ct)
    {
        var o = WebsiteOptions.From(config);
        var exe = FindBrowser(o.BrowserPath) ?? throw new ApiException(503,
            "Importing websites needs Chrome, Edge or Chromium on the Atelier server. Install one, or set Atelier:Website:BrowserPath to it.");
        var profile = Path.Combine(Path.GetTempPath(), "atelier-capture-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(profile);
        var psi = new ProcessStartInfo(exe) { RedirectStandardError = true, RedirectStandardOutput = true, UseShellExecute = false, CreateNoWindow = true };
        foreach (var a in new[] { "--headless=new", "--remote-debugging-port=0", "--remote-allow-origins=*", "--no-first-run", "--no-default-browser-check",
            "--disable-extensions", "--disable-sync", "--disable-background-networking", "--disable-component-update", "--disable-default-apps",
            "--mute-audio", "--hide-scrollbars", "--disable-features=Translate,MediaRouter,OptimizationHints", "--password-store=basic",
            $"--user-data-dir={profile}", "about:blank" })
            psi.ArgumentList.Add(a);
        if (OperatingSystem.IsLinux() && Environment.UserName == "root") psi.ArgumentList.Insert(0, "--no-sandbox");
        var proc = Process.Start(psi) ?? throw new ApiException(503, "The browser for website imports didn't start.");
        _ = proc.StandardOutput.ReadToEndAsync(CancellationToken.None);
        string? endpoint = null;
        using (var wait = CancellationTokenSource.CreateLinkedTokenSource(ct))
        {
            wait.CancelAfter(TimeSpan.FromSeconds(20));
            try
            {
                while (endpoint is null && await proc.StandardError.ReadLineAsync(wait.Token) is { } line)
                    if (line.IndexOf("ws://", StringComparison.Ordinal) is var i and >= 0) endpoint = line[i..].Trim();
            }
            catch (OperationCanceledException) when (!ct.IsCancellationRequested) { }
        }
        if (endpoint is null)
        {
            try { proc.Kill(true); } catch { /* already gone */ }
            throw new ApiException(503, "The browser for website imports didn't start in time.");
        }
        _ = Task.Run(async () => { try { while (await proc.StandardError.ReadLineAsync() is not null) { } } catch { } });
        var cdp = await Cdp.ConnectAsync(endpoint, ct);
        var browser = new ChromeBrowser(proc, profile, cdp, o, log);
        try { await browser.InitAsync(ct); }
        catch { await browser.DisposeAsync(); throw; }
        return browser;
    }
}

internal sealed class ChromeBrowser(Process proc, string profile, Cdp cdp, WebsiteOptions o, ILogger log) : IWebsiteBrowser
{
    private static readonly string Script = ReadScript();
    private string _session = "";
    private TaskCompletionSource _loaded = new(TaskCreationOptions.RunContinuationsAsynchronously);
    private readonly ConcurrentDictionary<string, bool> _hosts = new(StringComparer.OrdinalIgnoreCase);
    public int Blocked { get; private set; }

    private static string ReadScript()
    {
        using var s = typeof(ChromeBrowser).Assembly.GetManifestResourceStream("website-capture.js") ?? throw new InvalidOperationException("website-capture.js isn't embedded.");
        return new StreamReader(s).ReadToEnd();
    }

    public async Task InitAsync(CancellationToken ct)
    {
        cdp.OnEvent = OnEventAsync;
        var target = await cdp.SendAsync("Target.createTarget", new JsonObject { ["url"] = "about:blank" }, null, ct);
        var attached = await cdp.SendAsync("Target.attachToTarget", new JsonObject { ["targetId"] = target["targetId"]!.ToString(), ["flatten"] = true }, null, ct);
        _session = attached["sessionId"]!.ToString();
        await Send("Fetch.enable", new JsonObject { ["patterns"] = new JsonArray(new JsonObject { ["urlPattern"] = "*" }) }, ct);
        await Send("Network.enable", new JsonObject(), ct);
        await Send("Network.setBlockedURLs", new JsonObject { ["urls"] = new JsonArray("ws://*", "wss://*") }, ct);
        await Send("Page.enable", new JsonObject(), ct);
        await Send("Page.setLifecycleEventsEnabled", new JsonObject { ["enabled"] = true }, ct);
        // No downloads, pop-ups or permission prompts.
        await cdp.SendAsync("Browser.setDownloadBehavior", new JsonObject { ["behavior"] = "deny" }, null, ct);
    }

    private Task<JsonObject> Send(string method, JsonObject p, CancellationToken ct) => cdp.SendAsync(method, p, _session, ct);

    private async Task OnEventAsync(string method, JsonObject p, string? session)
    {
        if (method == "Fetch.requestPaused")
        {
            var id = p["requestId"]!.ToString();
            var url = p["request"]?["url"]?.ToString() ?? "";
            var ok = false;
            if (url.StartsWith("data:", StringComparison.Ordinal) || url.StartsWith("blob:", StringComparison.Ordinal)) ok = true;
            else if (Uri.TryCreate(url, UriKind.Absolute, out var u))
            {
                var key = u.Scheme + "://" + u.Authority;
                if (_hosts.TryGetValue(key, out var known)) ok = known;
                else
                {
                    ok = await AddressGuard.RefuseAsync(u, o.AllowPrivateAddresses, CancellationToken.None) is null;
                    _hosts[key] = ok;
                }
            }
            if (!ok) Blocked++;
            try
            {
                await cdp.SendAsync(ok ? "Fetch.continueRequest" : "Fetch.failRequest",
                    ok ? new JsonObject { ["requestId"] = id } : new JsonObject { ["requestId"] = id, ["errorReason"] = "BlockedByClient" }, session, CancellationToken.None);
            }
            catch (Exception e) when (e is CdpException or WebSocketException or OperationCanceledException) { }
        }
        else if (method == "Page.loadEventFired") _loaded.TrySetResult();
    }

    private async Task Metrics(int width, CancellationToken ct) =>
        await Send("Emulation.setDeviceMetricsOverride", new JsonObject { ["width"] = width, ["height"] = 900, ["deviceScaleFactor"] = 1, ["mobile"] = false }, ct);

    public async Task<string> OpenAsync(string url, int width, CancellationToken ct)
    {
        await Metrics(width, ct);
        _loaded = new(TaskCreationOptions.RunContinuationsAsynchronously);
        var nav = await Send("Page.navigate", new JsonObject { ["url"] = url }, ct);
        if (nav["errorText"]?.ToString() is { Length: > 0 } err)
            throw new ApiException(502, err.Contains("BLOCKED_BY_CLIENT") ? "That address can't be imported: it's on a private or local network." : $"The page couldn't be opened ({err}).");
        var timeout = Task.Delay(TimeSpan.FromSeconds(Math.Clamp(o.PageTimeoutSeconds, 5, 120)), ct);
        await Task.WhenAny(_loaded.Task, timeout);
        await SettleAsync(ct);
        var href = await Eval("location.href", ct);
        return href?.ToString() ?? url;
    }

    public async Task ResizeAsync(int width, CancellationToken ct)
    {
        await Metrics(width, ct);
        await Task.Delay(700, ct);
        await SettleAsync(ct);
    }

    /// <summary>Scrolls down and back so lazy images load, waits for fonts, and lets animations finish.</summary>
    private async Task SettleAsync(CancellationToken ct)
    {
        await Eval("""
            (async () => {
              const h = Math.min(20000, document.documentElement.scrollHeight);
              for (let y = 0; y < h; y += 700) { window.scrollTo(0, y); await new Promise(r => setTimeout(r, 60)); }
              window.scrollTo(0, 0);
              document.querySelectorAll('img[loading=lazy]').forEach(i => { i.loading = 'eager'; });
              try { await Promise.race([document.fonts.ready, new Promise(r => setTimeout(r, 3000))]); } catch {}
              await Promise.race([Promise.all([...document.images].filter(i => !i.complete).map(i => new Promise(r => { i.onload = i.onerror = r; }))), new Promise(r => setTimeout(r, 4000))]);
              await new Promise(r => setTimeout(r, 400));
              return true;
            })()
            """, ct);
    }

    private async Task<JsonNode?> Eval(string expression, CancellationToken ct)
    {
        var r = await Send("Runtime.evaluate", new JsonObject { ["expression"] = expression, ["awaitPromise"] = true, ["returnByValue"] = true, ["timeout"] = 30000 }, ct);
        if (r["exceptionDetails"] is JsonObject ex)
            throw new ApiException(502, "The page couldn't be read: " + (ex["exception"]?["description"]?.ToString() ?? ex["text"]?.ToString() ?? "script error").Split('\n')[0]);
        return r["result"]?["value"];
    }

    public async Task<JsonObject> CaptureAsync(CancellationToken ct) =>
        await Eval(Script, ct) as JsonObject ?? throw new ApiException(502, "The page couldn't be read.");

    public async Task<byte[]?> ShotAsync(double x, double y, double w, double h, CancellationToken ct)
    {
        if (w < 1 || h < 1 || w * h > 4_000_000) return null;
        try
        {
            var r = await Send("Page.captureScreenshot", new JsonObject
            {
                ["format"] = "png", ["captureBeyondViewport"] = true, ["fromSurface"] = true,
                ["clip"] = new JsonObject { ["x"] = Math.Max(0, x), ["y"] = Math.Max(0, y), ["width"] = w, ["height"] = h, ["scale"] = 2 },
            }, ct);
            return r["data"]?.ToString() is { } b64 ? Convert.FromBase64String(b64) : null;
        }
        catch (CdpException) { return null; }
    }

    public async ValueTask DisposeAsync()
    {
        try { await cdp.SendAsync("Browser.close", new JsonObject(), null, new CancellationTokenSource(2000).Token); } catch { /* closing anyway */ }
        await cdp.DisposeAsync();
        try { if (!proc.WaitForExit(3000)) proc.Kill(true); } catch { /* gone */ }
        proc.Dispose();
        for (var i = 0; i < 5; i++)
        {
            try { if (Directory.Exists(profile)) Directory.Delete(profile, true); break; }
            catch (IOException) { await Task.Delay(300); }
            catch (UnauthorizedAccessException) { await Task.Delay(300); }
        }
        if (Blocked > 0) log.LogInformation("Website import: {Count} request(s) to private or non-web addresses were blocked.", Blocked);
    }
}

public sealed class CdpException(string message) : Exception(message);

/// <summary>A minimal DevTools protocol client: commands with ids, answers matched by id, events to one handler.</summary>
internal sealed class Cdp : IAsyncDisposable
{
    private readonly ClientWebSocket _ws = new();
    private readonly ConcurrentDictionary<int, TaskCompletionSource<JsonObject>> _pending = new();
    private readonly SemaphoreSlim _sendLock = new(1, 1);
    private readonly CancellationTokenSource _stop = new();
    private int _next;
    private Task? _reader;
    public Func<string, JsonObject, string?, Task>? OnEvent { get; set; }

    public static async Task<Cdp> ConnectAsync(string endpoint, CancellationToken ct)
    {
        var c = new Cdp();
        c._ws.Options.KeepAliveInterval = TimeSpan.Zero;
        await c._ws.ConnectAsync(new Uri(endpoint), ct);
        c._reader = Task.Run(c.ReadLoopAsync);
        return c;
    }

    public async Task<JsonObject> SendAsync(string method, JsonObject p, string? session, CancellationToken ct)
    {
        var id = Interlocked.Increment(ref _next);
        var tcs = new TaskCompletionSource<JsonObject>(TaskCreationOptions.RunContinuationsAsynchronously);
        _pending[id] = tcs;
        var msg = new JsonObject { ["id"] = id, ["method"] = method, ["params"] = p };
        if (session != null) msg["sessionId"] = session;
        var bytes = Encoding.UTF8.GetBytes(msg.ToJsonString());
        await _sendLock.WaitAsync(ct);
        try { await _ws.SendAsync(bytes, WebSocketMessageType.Text, true, ct); }
        finally { _sendLock.Release(); }
        using var reg = ct.Register(() => tcs.TrySetCanceled(ct));
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(90));
        using var reg2 = timeout.Token.Register(() => tcs.TrySetException(new CdpException($"The browser didn't answer {method}.")));
        try { return await tcs.Task; }
        finally { _pending.TryRemove(id, out _); }
    }

    private async Task ReadLoopAsync()
    {
        var buffer = new byte[1 << 16];
        using var ms = new MemoryStream();
        try
        {
            while (_ws.State == WebSocketState.Open && !_stop.IsCancellationRequested)
            {
                ms.SetLength(0);
                WebSocketReceiveResult r;
                do
                {
                    r = await _ws.ReceiveAsync(buffer, _stop.Token);
                    if (r.MessageType == WebSocketMessageType.Close) return;
                    ms.Write(buffer, 0, r.Count);
                    if (ms.Length > 256L * 1024 * 1024) throw new CdpException("The browser sent too much at once.");
                } while (!r.EndOfMessage);
                if (JsonNode.Parse(ms.ToArray()) is not JsonObject m) continue;
                if (m["id"] is JsonNode idn && _pending.TryGetValue(idn.GetValue<int>(), out var tcs))
                {
                    if (m["error"] is JsonObject e) tcs.TrySetException(new CdpException(e["message"]?.ToString() ?? "error"));
                    else tcs.TrySetResult(m["result"] as JsonObject ?? new JsonObject());
                }
                else if (m["method"]?.ToString() is { } method && OnEvent is { } handler)
                {
                    var p = m["params"] as JsonObject ?? new JsonObject();
                    var session = m["sessionId"]?.ToString();
                    _ = Task.Run(() => handler(method, p, session));
                }
            }
        }
        catch (Exception e) when (e is WebSocketException or OperationCanceledException or JsonException or CdpException) { }
        finally
        {
            foreach (var t in _pending.Values) t.TrySetException(new CdpException("The browser closed."));
        }
    }

    public async ValueTask DisposeAsync()
    {
        _stop.Cancel();
        try { if (_ws.State == WebSocketState.Open) await _ws.CloseOutputAsync(WebSocketCloseStatus.NormalClosure, "", new CancellationTokenSource(1000).Token); } catch { }
        if (_reader != null) try { await _reader.WaitAsync(TimeSpan.FromSeconds(2)); } catch { }
        _ws.Dispose();
    }
}
