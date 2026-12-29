using System.Collections.Concurrent;
using System.Text.Json.Nodes;
using Microsoft.Extensions.Logging;

namespace Atelier.Core;

/// <summary>One person's open connection to a file. Sending only queues the message: each connection writes in its own loop.</summary>
public interface IRoomConnection
{
    string ConnectionId { get; }
    User User { get; }
    bool CanEdit { get; }
    /// <summary>Which parts of the file (shared design system, sites) this person may change.</summary>
    IEditGuard? Guard => null;
    void Send(string json);
}

/// <summary>
/// A file being edited: the authoritative document in memory, everyone connected to it, and their cursors. Batches of
/// operations are applied one at a time in arrival order (that order decides which edit of a property wins), logged,
/// acknowledged to the sender and passed to everyone else with the new version.
/// </summary>
public sealed class Room
{
    public const int SnapshotEvery = 200;
    private readonly IAtelierStore _store;
    private readonly ILogger _log;
    private readonly SemaphoreSlim _gate = new(1, 1);
    private readonly List<IRoomConnection> _connections = [];
    private readonly Dictionary<string, JsonObject> _presence = new();
    private int _sinceSnapshot;
    private string _lastEditor = "";

    public Guid FileId { get; }
    public Document Document { get; }
    public int Count { get { lock (_connections) return _connections.Count; } }

    private Room(Guid fileId, Document doc, IAtelierStore store, ILogger log) => (FileId, Document, _store, _log) = (fileId, doc, store, log);

    public static async Task<Room> LoadAsync(Guid fileId, IAtelierStore store, ILogger log, CancellationToken ct = default)
    {
        var file = await store.GetFileAsync(fileId, ct) ?? throw new DocumentException("There's no such file.");
        var snap = await store.GetSnapshotAsync(fileId, ct);
        var doc = snap is { } s ? Document.FromJson(s.Json) : Document.CreateNew(file.Name);
        // Operations logged after the snapshot: replay them, so nothing applied before a restart is lost.
        foreach (var (version, json) in await store.GetOpsAsync(fileId, doc.Version, ct))
        {
            try { doc.Apply((JsonArray)JsonNode.Parse(json)!); doc.Version = version; }
            catch (DocumentException e) { log.LogWarning("Skipped logged batch {Version} of {File}: {Error}", version, fileId, e.Message); }
        }
        return new Room(fileId, doc, store, log);
    }

    private static JsonObject Peer(IRoomConnection c, JsonObject? presence) => new()
    {
        ["connectionId"] = c.ConnectionId, ["userId"] = c.User.Id.ToString(), ["name"] = c.User.FullName.Length > 0 ? c.User.FullName : c.User.UserName,
        ["color"] = c.User.Color, ["canEdit"] = c.CanEdit, ["presence"] = presence?.DeepClone()
    };

    /// <summary>The first message for a read-only view of a fixed version (the approved one): no peers, no live edits.</summary>
    public static JsonObject StaticInit(Document doc, IRoomConnection conn, int approvedNumber) => new()
    {
        ["t"] = "init", ["v"] = doc.Version, ["nodes"] = doc.ToJsonObject()["nodes"]!.DeepClone(), ["me"] = Peer(conn, null), ["peers"] = new JsonArray(),
        ["approved"] = approvedNumber,
    };

    /// <summary>A message from the server to everyone in the room (such as "comments changed").</summary>
    public void Signal(string json) => Broadcast(json, null);

    private void Broadcast(string json, IRoomConnection? except)
    {
        lock (_connections) foreach (var c in _connections) if (!ReferenceEquals(c, except)) c.Send(json);
    }

    public async Task JoinAsync(IRoomConnection conn, CancellationToken ct = default)
    {
        await _gate.WaitAsync(ct);
        try
        {
            JsonArray peers;
            lock (_connections)
            {
                peers = new JsonArray(_connections.Select(c => (JsonNode)Peer(c, _presence.GetValueOrDefault(c.ConnectionId))).ToArray());
                _connections.Add(conn);
            }
            var init = new JsonObject
            {
                ["t"] = "init", ["v"] = Document.Version, ["nodes"] = Document.ToJsonObject()["nodes"]!.DeepClone(),
                ["me"] = Peer(conn, null), ["peers"] = peers
            };
            conn.Send(init.ToJsonString());
            Broadcast(new JsonObject { ["t"] = "join", ["peer"] = Peer(conn, null) }.ToJsonString(), conn);
        }
        finally { _gate.Release(); }
    }

    /// <returns>True when the room is now empty (its document has been saved).</returns>
    public async Task<bool> LeaveAsync(IRoomConnection conn, CancellationToken ct = default)
    {
        await _gate.WaitAsync(ct);
        try
        {
            bool empty;
            lock (_connections)
            {
                _connections.Remove(conn);
                _presence.Remove(conn.ConnectionId);
                empty = _connections.Count == 0;
            }
            Broadcast(new JsonObject { ["t"] = "leave", ["connectionId"] = conn.ConnectionId }.ToJsonString(), null);
            if (empty) await SnapshotAsync(ct);
            return empty;
        }
        finally { _gate.Release(); }
    }

    /// <summary>Applies one batch: all of it, or none (then only the sender hears why).</summary>
    public async Task SubmitAsync(IRoomConnection conn, string batch, JsonArray ops, CancellationToken ct = default)
    {
        if (!conn.CanEdit)
        {
            conn.Send(new JsonObject { ["t"] = "reject", ["batch"] = batch, ["reason"] = "You can view this file but not change it." }.ToJsonString());
            return;
        }
        await _gate.WaitAsync(ct);
        try
        {
            try { Document.Apply(ops, conn.Guard); }
            catch (DocumentException e)
            {
                conn.Send(new JsonObject { ["t"] = "reject", ["batch"] = batch, ["reason"] = e.Message, ["v"] = Document.Version }.ToJsonString());
                return;
            }
            var v = Document.Version;
            var json = ops.ToJsonString();
            await _store.AppendOpsAsync(FileId, v, json, ct);
            _lastEditor = conn.User.FullName.Length > 0 ? conn.User.FullName : conn.User.UserName;
            conn.Send(new JsonObject { ["t"] = "ack", ["batch"] = batch, ["v"] = v }.ToJsonString());
            Broadcast($"{{\"t\":\"ops\",\"v\":{v},\"from\":\"{conn.ConnectionId}\",\"ops\":{json}}}", conn);
            if (++_sinceSnapshot >= SnapshotEvery) await SnapshotAsync(ct);
        }
        finally { _gate.Release(); }
    }

    /// <summary>Edits made by Atelier itself (resetting the draft to a restored version): applied, logged and sent to everyone.</summary>
    public async Task ApplyAsServerAsync(JsonArray ops, string by, CancellationToken ct = default)
    {
        await _gate.WaitAsync(ct);
        try
        {
            Document.Apply(ops);
            var v = Document.Version;
            var json = ops.ToJsonString();
            await _store.AppendOpsAsync(FileId, v, json, ct);
            _lastEditor = by;
            Broadcast($"{{\"t\":\"ops\",\"v\":{v},\"from\":\"server\",\"ops\":{json}}}", null);
            if (++_sinceSnapshot >= SnapshotEvery) await SnapshotAsync(ct);
        }
        finally { _gate.Release(); }
    }

    /// <summary>Cursor, selection and page: passed on to the others, never stored.</summary>
    public void Presence(IRoomConnection conn, JsonObject presence)
    {
        if (presence.ToJsonString().Length > 8192) return;
        lock (_connections) _presence[conn.ConnectionId] = presence;
        Broadcast(new JsonObject { ["t"] = "presence", ["from"] = conn.ConnectionId, ["presence"] = presence.DeepClone() }.ToJsonString(), conn);
    }

    private async Task SnapshotAsync(CancellationToken ct)
    {
        if (_sinceSnapshot == 0 && await _store.GetSnapshotAsync(FileId, ct) is not null) return;
        await _store.SaveSnapshotAsync(FileId, Document.Version, Document.ToJson(), ct);
        _sinceSnapshot = 0;
        if (await _store.GetFileAsync(FileId, ct) is { } file && _lastEditor.Length > 0)
        {
            file.UpdatedUtc = DateTime.UtcNow;
            file.UpdatedBy = _lastEditor;
            await _store.SaveFileAsync(file, ct);
        }
    }

    /// <summary>The document as JSON, read between batches.</summary>
    public async Task<string> ToJsonAsync(CancellationToken ct = default)
    {
        await _gate.WaitAsync(ct);
        try { return Document.ToJson(); } finally { _gate.Release(); }
    }

    public async Task SaveAsync(CancellationToken ct = default)
    {
        await _gate.WaitAsync(ct);
        try { await SnapshotAsync(ct); } finally { _gate.Release(); }
    }
}

/// <summary>The open rooms of this server (one per file being edited). One server instance holds a file's room.</summary>
public sealed class RoomManager(IAtelierStore store, ILogger<RoomManager> log)
{
    private readonly ConcurrentDictionary<Guid, Task<Room>> _rooms = new();
    private readonly SemaphoreSlim _gate = new(1, 1);

    public async Task<Room> OpenAsync(Guid fileId, CancellationToken ct = default)
    {
        await _gate.WaitAsync(ct);
        try { return await _rooms.GetOrAdd(fileId, id => Room.LoadAsync(id, store, log)); }
        catch { _rooms.TryRemove(fileId, out _); throw; }
        finally { _gate.Release(); }
    }

    public async Task CloseIfEmptyAsync(Room room)
    {
        await _gate.WaitAsync();
        try { if (room.Count == 0) _rooms.TryRemove(room.FileId, out _); }
        finally { _gate.Release(); }
    }

    /// <summary>A file's current document: from its open room, else as stored.</summary>
    public async Task<string> ReadJsonAsync(Guid fileId, CancellationToken ct = default) =>
        _rooms.TryGetValue(fileId, out var r) ? await (await r).ToJsonAsync(ct) : (await Room.LoadAsync(fileId, store, log, ct)).Document.ToJson();

    public bool IsOpen(Guid fileId) => _rooms.ContainsKey(fileId);

    /// <summary>Tells everyone with the file open live (not read-only views) something changed outside the document.</summary>
    public async Task SignalAsync(Guid fileId, string json)
    {
        if (_rooms.TryGetValue(fileId, out var r) && r.IsCompletedSuccessfully) (await r).Signal(json);
    }

    /// <summary>Applies Atelier's own edits to a file's draft, in batches, whether or not anyone has it open.</summary>
    public async Task ApplyAsServerAsync(Guid fileId, IReadOnlyList<JsonArray> batches, string by, CancellationToken ct = default)
    {
        var room = await OpenAsync(fileId, ct);
        foreach (var b in batches) await room.ApplyAsServerAsync(b, by, ct);
        if (room.Count == 0) { await room.SaveAsync(ct); await CloseIfEmptyAsync(room); }
    }

    public async Task SaveAllAsync()
    {
        foreach (var r in _rooms.Values) await (await r).SaveAsync();
    }
}
