using System.Buffers.Binary;
using System.Text.Json.Nodes;
using Atelier.Core;

namespace Atelier.Server;

/// <summary>The first Admin: created on an empty store from Atelier:Seed:AdminPassword (or ATELIER_ADMIN_PASSWORD).</summary>
public static class Seed
{
    private static readonly string[] Palette = ["#2563eb", "#db2777", "#059669", "#d97706", "#7c3aed", "#dc2626", "#0891b2", "#65a30d"];
    public static string ColorFor(string name) => Palette[(uint)name.ToLowerInvariant().GetHashCode() % Palette.Length];

    public static async Task EnsureAdminAsync(IAtelierStore store, IConfiguration config, ILogger log)
    {
        if (await store.HasUsersAsync()) return;
        var password = config["Atelier:Seed:AdminPassword"] is { Length: > 0 } p ? p : Environment.GetEnvironmentVariable("ATELIER_ADMIN_PASSWORD");
        if (string.IsNullOrWhiteSpace(password))
        {
            log.LogWarning("No users yet: set Atelier:Seed:AdminPassword (or ATELIER_ADMIN_PASSWORD) and restart to create the admin account.");
            return;
        }
        Passwords.CheckStrength(password);
        await store.SaveUserAsync(new User { UserName = "admin", FullName = "Admin", Role = Roles.Admin, PasswordHash = Passwords.Hash(password), Color = Palette[0] });
        log.LogInformation("Created the admin account (user name: admin).");
    }

    /// <summary>Stores from before approvals called designers "Editor".</summary>
    public static async Task MigrateRolesAsync(IAtelierStore store, ILogger log)
    {
        foreach (var u in (await store.ListUsersAsync()).Where(u => u.Role == Roles.LegacyEditor))
        {
            u.Role = Roles.Designer;
            await store.SaveUserAsync(u);
            log.LogInformation("{User} is now a Designer (Editor was renamed).", u.UserName);
        }
    }
}

/// <summary>Creating, renaming, copying and deleting files, and the images in them.</summary>
/// <summary>Projects: groups of files, open to everyone or private to their members.</summary>
public sealed class ProjectService(IAtelierStore store)
{
    public static string CleanName(string? name)
    {
        var n = (name ?? "").Trim();
        if (n.Length == 0) throw new ApiException(400, "Give the project a name.");
        return n.Length > 200 ? n[..200] : n;
    }

    private static string CleanDescription(string? d) { var t = (d ?? "").Trim(); return t.Length > 1000 ? t[..1000] : t; }

    private async Task<List<Guid>> MembersAsync(IEnumerable<Guid>? ids, User me)
    {
        var known = (await store.ListUsersAsync()).Select(u => u.Id).ToHashSet();
        // Whoever makes or changes a private project stays in it (unless an Admin, who sees everything anyway).
        var list = (ids ?? []).Where(known.Contains).Distinct().ToList();
        if (me.Role != Roles.Admin && !list.Contains(me.Id)) list.Insert(0, me.Id);
        return list;
    }

    public async Task<Project> VisibleAsync(User me, Guid id) =>
        (await store.ListProjectsAsync()).FirstOrDefault(p => p.Id == id && p.CanSee(me)) ?? throw new ApiException(404, "There's no such project.");

    public async Task<Project> CreateAsync(User me, string? name, string? description, bool isPrivate, List<Guid>? memberIds)
    {
        if (!Roles.CanEdit(me.Role)) throw new ApiException(403, "Viewers can't make projects.");
        var p = new Project { Name = CleanName(name), Description = CleanDescription(description), Private = isPrivate, CreatedBy = me.Id };
        p.MemberIds = await MembersAsync(memberIds, me);
        await store.SaveProjectAsync(p);
        return p;
    }

    public async Task<Project> UpdateAsync(User me, Guid id, string? name, string? description, bool? isPrivate, List<Guid>? memberIds)
    {
        var p = await VisibleAsync(me, id);
        if (!p.CanManage(me)) throw new ApiException(403, "Only Admins and whoever made the project can change it.");
        if (name is not null) p.Name = CleanName(name);
        if (description is not null) p.Description = CleanDescription(description);
        if (isPrivate is not null) p.Private = isPrivate.Value;
        if (memberIds is not null) p.MemberIds = await MembersAsync(memberIds, me);
        p.UpdatedUtc = DateTime.UtcNow;
        await store.SaveProjectAsync(p);
        return p;
    }

    public async Task DeleteAsync(User me, Guid id)
    {
        var p = await VisibleAsync(me, id);
        if (!p.CanManage(me)) throw new ApiException(403, "Only Admins and whoever made the project can delete it.");
        await store.DeleteProjectAsync(id);
    }

    /// <summary>Where a new or moved file may go: null (no project) or a project this person sees.</summary>
    public async Task<Guid?> TargetAsync(User me, Guid? projectId) => projectId is { } id ? (await VisibleAsync(me, id)).Id : null;

    public async Task<DesignFile> MoveAsync(User me, Guid fileId, Guid? projectId)
    {
        var f = await store.GetFileAsync(fileId) ?? throw new ApiException(404, "There's no such file.");
        f.ProjectId = await TargetAsync(me, projectId);
        f.UpdatedUtc = DateTime.UtcNow;
        f.UpdatedBy = me.FullName;
        await store.SaveFileAsync(f);
        return f;
    }
}

public sealed class FileService(IAtelierStore store, RoomManager rooms, ApprovalStore approvals)
{
    private static string Name(string? name)
    {
        var n = (name ?? "").Trim();
        if (n.Length == 0) n = "Untitled";
        return n.Length > 200 ? n[..200] : n;
    }

    public async Task<DesignFile> CreateAsync(User user, string? name, Guid? projectId = null)
    {
        var f = new DesignFile { Name = Name(name), CreatedBy = user.Id, UpdatedBy = user.FullName, ProjectId = projectId };
        await store.SaveFileAsync(f);
        var json = Document.CreateNew(f.Name).ToJson();
        await store.SaveSnapshotAsync(f.Id, 0, json);
        // Nothing approved yet: the approved version is the empty file.
        await store.SaveApprovedAsync(new ApprovedVersion { FileId = f.Id, Number = 0, ApprovedBy = LibraryService.Display(user), Json = json });
        return f;
    }

    public async Task<DesignFile> RenameAsync(User user, Guid id, string? name)
    {
        var f = await store.GetFileAsync(id) ?? throw new ApiException(404, "There's no such file.");
        f.Name = Name(name);
        f.UpdatedUtc = DateTime.UtcNow;
        f.UpdatedBy = user.FullName;
        await store.SaveFileAsync(f);
        return f;
    }

    public async Task DeleteAsync(User user, Guid id)
    {
        if (await store.GetFileAsync(id) is null) return;
        if (rooms.IsOpen(id)) throw new ApiException(409, "Someone has this file open. Ask them to close it first.");
        await store.DeleteFileAsync(id);
    }

    /// <summary>A copy of the file as it is now, images included (they're copied so each file owns its own).</summary>
    public async Task<DesignFile> DuplicateAsync(User user, Guid id)
    {
        var source = await store.GetFileAsync(id) ?? throw new ApiException(404, "There's no such file.");
        var doc = Document.FromJson(await rooms.ReadJsonAsync(id));
        // The copy's approved version is the original's approved version: copying never approves anything.
        var approved = Document.FromJson((await approvals.GetAsync(id)).Json);
        var copy = new DesignFile { Name = Name(source.Name + " (copy)"), CreatedBy = user.Id, UpdatedBy = user.FullName, ProjectId = source.ProjectId };
        var map = new Dictionary<string, string>();
        foreach (var n in doc.Nodes.Values.Concat(approved.Nodes.Values).Where(n => n["assetId"] is not null))
        {
            var old = n["assetId"]!.GetValue<string>();
            if (!map.TryGetValue(old, out var fresh) && Guid.TryParse(old, out var oid) && await store.GetAssetAsync(oid) is { } a)
            {
                var clone = new Asset { FileId = copy.Id, ContentType = a.ContentType, Data = a.Data, Width = a.Width, Height = a.Height };
                await store.SaveAssetAsync(clone);
                map[old] = fresh = clone.Id.ToString();
            }
            if (fresh != null) n["assetId"] = fresh;
        }
        doc.Version = 0;
        doc.Nodes[Document.RootId]["name"] = copy.Name;
        approved.Nodes[Document.RootId]["name"] = copy.Name;
        await store.SaveFileAsync(copy);
        await store.SaveSnapshotAsync(copy.Id, 0, doc.ToJson());
        await store.SaveApprovedAsync(new ApprovedVersion { FileId = copy.Id, Number = 0, ApprovedBy = LibraryService.Display(user), Json = approved.ToJson() });
        return copy;
    }

    public async Task<object> AddImageAsync(Guid fileId, IFormFile upload, int maxMegabytes)
    {
        _ = await store.GetFileAsync(fileId) ?? throw new ApiException(404, "There's no such file.");
        if (upload.Length > maxMegabytes * 1024L * 1024) throw new ApiException(413, $"Images are at most {maxMegabytes} MB.");
        using var ms = new MemoryStream();
        await upload.CopyToAsync(ms);
        var data = ms.ToArray();
        var (type, w, h) = Images.Inspect(data) ?? throw new ApiException(415, "Use a PNG, JPEG, GIF or WebP image.");
        var asset = new Asset { FileId = fileId, ContentType = type, Data = data, Width = w, Height = h };
        await store.SaveAssetAsync(asset);
        return new { id = asset.Id, width = w, height = h, contentType = type };
    }

    public async Task SetThumbnailAsync(Guid fileId, byte[] png, bool approved = false)
    {
        var f = await store.GetFileAsync(fileId) ?? throw new ApiException(404, "There's no such file.");
        if (png.Length > 2 * 1024 * 1024 || Images.Inspect(png) is not ("image/png", _, _)) throw new ApiException(400, "A thumbnail is a PNG up to 2 MB.");
        var asset = new Asset { FileId = fileId, ContentType = "image/png", Data = png };
        await store.SaveAssetAsync(asset);
        if (approved) f.ApprovedThumbnailId = asset.Id; else f.ThumbnailId = asset.Id;
        await store.SaveFileAsync(f);
    }
}

/// <summary>Image type and size from the file's own bytes (the browser's claimed type is ignored). SVG isn't accepted: it can carry scripts.</summary>
public static class Images
{
    public static (string Type, int Width, int Height)? Inspect(byte[] d)
    {
        if (d.Length > 24 && d[0] == 0x89 && d[1] == 'P' && d[2] == 'N' && d[3] == 'G')
            return ("image/png", (int)BinaryPrimitives.ReadUInt32BigEndian(d.AsSpan(16)), (int)BinaryPrimitives.ReadUInt32BigEndian(d.AsSpan(20)));
        if (d.Length > 10 && d[0] == 'G' && d[1] == 'I' && d[2] == 'F')
            return ("image/gif", BinaryPrimitives.ReadUInt16LittleEndian(d.AsSpan(6)), BinaryPrimitives.ReadUInt16LittleEndian(d.AsSpan(8)));
        if (d.Length > 30 && d[0] == 'R' && d[1] == 'I' && d[2] == 'F' && d[3] == 'F' && d[8] == 'W' && d[9] == 'E' && d[10] == 'B' && d[11] == 'P')
        {
            var chunk = System.Text.Encoding.ASCII.GetString(d, 12, 4);
            return chunk switch
            {
                "VP8X" => ("image/webp", 1 + (d[24] | d[25] << 8 | d[26] << 16), 1 + (d[27] | d[28] << 8 | d[29] << 16)),
                "VP8 " => ("image/webp", BinaryPrimitives.ReadUInt16LittleEndian(d.AsSpan(26)) & 0x3fff, BinaryPrimitives.ReadUInt16LittleEndian(d.AsSpan(28)) & 0x3fff),
                "VP8L" => ("image/webp", 1 + ((d[22] << 8 | d[21]) & 0x3fff), 1 + ((d[24] << 10 | d[23] << 2 | d[22] >> 6) & 0x3fff)),
                _ => ("image/webp", 0, 0)
            };
        }
        if (d.Length > 4 && d[0] == 0xFF && d[1] == 0xD8)
        {
            for (var i = 2; i + 9 < d.Length;)
            {
                if (d[i] != 0xFF) { i++; continue; }
                var marker = d[i + 1];
                var len = d[i + 2] << 8 | d[i + 3];
                if (marker is >= 0xC0 and <= 0xCF and not 0xC4 and not 0xC8 and not 0xCC)
                    return ("image/jpeg", d[i + 7] << 8 | d[i + 8], d[i + 5] << 8 | d[i + 6]);
                i += 2 + len;
            }
            return ("image/jpeg", 0, 0);
        }
        return null;
    }
}
