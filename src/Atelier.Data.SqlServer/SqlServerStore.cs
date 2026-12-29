using Atelier.Core;
using Microsoft.EntityFrameworkCore;

namespace Atelier.Data.SqlServer;

public sealed class SnapshotRow
{
    public Guid FileId { get; set; }
    public long Version { get; set; }
    public string Json { get; set; } = "";
}

public sealed class OpRow
{
    public long Id { get; set; }
    public Guid FileId { get; set; }
    public long Version { get; set; }
    public string Json { get; set; } = "";
}

public sealed class ReviewRow
{
    public Guid Id { get; set; }
    public Guid FileId { get; set; }
    public DateTime UpdatedUtc { get; set; }
    public string Json { get; set; } = "";
}

public sealed class HistoryRow
{
    public Guid FileId { get; set; }
    public int Number { get; set; }
    public DateTime ApprovedUtc { get; set; }
    public string Meta { get; set; } = "";
    public string Json { get; set; } = "";
}

public sealed class CommentRow
{
    public Guid Id { get; set; }
    public Guid FileId { get; set; }
    public string Json { get; set; } = "";
}

public sealed class ProjectRow
{
    public Guid Id { get; set; }
    public string Json { get; set; } = "";
}

public sealed class SettingRow
{
    public string Key { get; set; } = "";
    public string Value { get; set; } = "";
}

public sealed class AtelierDbContext(DbContextOptions<AtelierDbContext> options) : DbContext(options)
{
    public DbSet<User> Users => Set<User>();
    public DbSet<DesignFile> Files => Set<DesignFile>();
    public DbSet<SnapshotRow> Snapshots => Set<SnapshotRow>();
    public DbSet<OpRow> Ops => Set<OpRow>();
    public DbSet<Asset> Assets => Set<Asset>();
    public DbSet<AccessToken> Tokens => Set<AccessToken>();
    public DbSet<PublishedLibrary> Libraries => Set<PublishedLibrary>();
    public DbSet<Site> Sites => Set<Site>();
    public DbSet<ApprovedVersion> Approved => Set<ApprovedVersion>();
    public DbSet<ReviewRow> Reviews => Set<ReviewRow>();
    public DbSet<HistoryRow> History => Set<HistoryRow>();
    public DbSet<Notification> Notifications => Set<Notification>();
    public DbSet<SettingRow> Settings => Set<SettingRow>();
    public DbSet<ProjectRow> Projects => Set<ProjectRow>();
    public DbSet<BrandFont> Fonts => Set<BrandFont>();
    public DbSet<CommentRow> Comments => Set<CommentRow>();

    protected override void OnModelCreating(ModelBuilder b)
    {
        b.Entity<User>(e =>
        {
            e.HasKey(x => x.Id);
            e.Property(x => x.UserName).HasMaxLength(100);
            e.HasIndex(x => x.UserName).IsUnique();
            e.Property(x => x.FullName).HasMaxLength(200);
            e.Property(x => x.Role).HasMaxLength(20);
            e.Property(x => x.PasswordHash).HasMaxLength(200);
            e.Property(x => x.Color).HasMaxLength(20);
            e.Property(x => x.Sites).HasMaxLength(2000);
            e.Property(x => x.Email).HasMaxLength(320);
            e.Ignore(x => x.SiteList);
        });
        b.Entity<DesignFile>(e =>
        {
            e.HasKey(x => x.Id);
            e.Property(x => x.Name).HasMaxLength(200);
            e.Property(x => x.UpdatedBy).HasMaxLength(200);
        });
        b.Entity<SnapshotRow>(e => { e.ToTable("Snapshots"); e.HasKey(x => x.FileId); });
        b.Entity<OpRow>(e => { e.ToTable("Ops"); e.HasKey(x => x.Id); e.HasIndex(x => new { x.FileId, x.Version }); });
        b.Entity<Asset>(e => { e.HasKey(x => x.Id); e.HasIndex(x => x.FileId); e.Property(x => x.ContentType).HasMaxLength(100); });
        b.Entity<AccessToken>(e => { e.ToTable("AccessTokens"); e.HasKey(x => x.Id); e.HasIndex(x => x.Hash).IsUnique(); e.Property(x => x.Hash).HasMaxLength(100); e.Property(x => x.Name).HasMaxLength(200); e.Property(x => x.Prefix).HasMaxLength(40); });
        b.Entity<PublishedLibrary>(e => { e.ToTable("Libraries"); e.HasKey(x => x.FileId); e.Property(x => x.PublishedBy).HasMaxLength(200); });
        b.Entity<Site>(e => { e.ToTable("Sites"); e.HasKey(x => x.Key); e.Property(x => x.Key).HasMaxLength(40); e.Property(x => x.Name).HasMaxLength(200); e.Property(x => x.Description).HasMaxLength(1000); });
        b.Entity<ApprovedVersion>(e =>
        {
            e.ToTable("ApprovedVersions"); e.HasKey(x => x.FileId); e.Property(x => x.ApprovedBy).HasMaxLength(200);
            e.Property(x => x.Parts).HasConversion(v => string.Join(",", v), v => v.Split(',', StringSplitOptions.RemoveEmptyEntries).ToList()).HasMaxLength(2000)
                .Metadata.SetValueComparer(new Microsoft.EntityFrameworkCore.ChangeTracking.ValueComparer<List<string>>((a, c) => a!.SequenceEqual(c!), v => v.Aggregate(0, (h, x) => HashCode.Combine(h, x.GetHashCode())), v => v.ToList()));
        });
        b.Entity<HistoryRow>(e => { e.ToTable("ApprovedHistory"); e.HasKey(x => new { x.FileId, x.Number }); });
        b.Entity<Notification>(e => { e.ToTable("Notifications"); e.HasKey(x => x.Id); e.HasIndex(x => new { x.UserId, x.CreatedUtc }); e.Property(x => x.Kind).HasMaxLength(40); e.Property(x => x.Title).HasMaxLength(400); e.Property(x => x.Url).HasMaxLength(400); e.Property(x => x.By).HasMaxLength(200); });
        b.Entity<SettingRow>(e => { e.ToTable("Settings"); e.HasKey(x => x.Key); e.Property(x => x.Key).HasMaxLength(100); });
        b.Entity<ReviewRow>(e => { e.ToTable("Reviews"); e.HasKey(x => x.Id); e.HasIndex(x => x.FileId); });
        b.Entity<ProjectRow>(e => { e.ToTable("Projects"); e.HasKey(x => x.Id); });
        b.Entity<CommentRow>(e => { e.ToTable("CanvasComments"); e.HasKey(x => x.Id); e.HasIndex(x => x.FileId); });
        b.Entity<BrandFont>(e => { e.ToTable("Fonts"); e.HasKey(x => x.Id); e.Property(x => x.Family).HasMaxLength(60); e.Property(x => x.Style).HasMaxLength(10); e.Property(x => x.Format).HasMaxLength(10); e.Property(x => x.UploadedBy).HasMaxLength(200); });
    }
}

/// <summary>The production store: users, files, document snapshots, the operations log and images in SQL Server.</summary>
public sealed class SqlServerStore(IDbContextFactory<AtelierDbContext> factory) : IAtelierStore
{
    public async Task InitializeAsync(CancellationToken ct = default)
    {
        await using var db = await factory.CreateDbContextAsync(ct);
        await db.Database.EnsureCreatedAsync(ct);
        // EnsureCreated adds nothing to a database that already exists: tables added since the first version.
        await db.Database.ExecuteSqlRawAsync("""
            IF OBJECT_ID(N'AccessTokens') IS NULL CREATE TABLE AccessTokens (Id uniqueidentifier NOT NULL PRIMARY KEY, UserId uniqueidentifier NOT NULL,
                Name nvarchar(200) NOT NULL, Hash nvarchar(100) NOT NULL, Prefix nvarchar(40) NOT NULL, CreatedUtc datetime2 NOT NULL,
                LastUsedUtc datetime2 NULL, ExpiresUtc datetime2 NULL);
            IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_AccessTokens_Hash') CREATE UNIQUE INDEX IX_AccessTokens_Hash ON AccessTokens (Hash);
            IF OBJECT_ID(N'Libraries') IS NULL CREATE TABLE Libraries (FileId uniqueidentifier NOT NULL PRIMARY KEY, Version int NOT NULL,
                PublishedUtc datetime2 NOT NULL, PublishedBy nvarchar(200) NOT NULL, Json nvarchar(max) NOT NULL);
            IF COL_LENGTH(N'Libraries', N'ApprovedVersion') IS NULL ALTER TABLE Libraries ADD ApprovedVersion int NOT NULL DEFAULT 0;
            IF COL_LENGTH(N'Users', N'Sites') IS NULL ALTER TABLE Users ADD Sites nvarchar(2000) NOT NULL DEFAULT '*';
            IF COL_LENGTH(N'Files', N'ApprovedThumbnailId') IS NULL ALTER TABLE Files ADD ApprovedThumbnailId uniqueidentifier NULL;
            IF OBJECT_ID(N'Sites') IS NULL CREATE TABLE Sites ([Key] nvarchar(40) NOT NULL PRIMARY KEY, Name nvarchar(200) NOT NULL,
                Description nvarchar(1000) NOT NULL, CreatedUtc datetime2 NOT NULL);
            IF OBJECT_ID(N'ApprovedVersions') IS NULL CREATE TABLE ApprovedVersions (FileId uniqueidentifier NOT NULL PRIMARY KEY, Number int NOT NULL,
                ApprovedUtc datetime2 NOT NULL, ApprovedBy nvarchar(200) NOT NULL, ReviewId uniqueidentifier NULL, Json nvarchar(max) NOT NULL);
            IF OBJECT_ID(N'Reviews') IS NULL CREATE TABLE Reviews (Id uniqueidentifier NOT NULL PRIMARY KEY, FileId uniqueidentifier NOT NULL,
                UpdatedUtc datetime2 NOT NULL, Json nvarchar(max) NOT NULL);
            IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_Reviews_FileId') CREATE INDEX IX_Reviews_FileId ON Reviews (FileId);
            IF COL_LENGTH(N'Users', N'Email') IS NULL ALTER TABLE Users ADD Email nvarchar(320) NOT NULL DEFAULT '';
            IF COL_LENGTH(N'Users', N'EmailNotifications') IS NULL ALTER TABLE Users ADD EmailNotifications bit NOT NULL DEFAULT 1;
            IF COL_LENGTH(N'ApprovedVersions', N'Note') IS NULL ALTER TABLE ApprovedVersions ADD Note nvarchar(max) NOT NULL DEFAULT '';
            IF COL_LENGTH(N'ApprovedVersions', N'Parts') IS NULL ALTER TABLE ApprovedVersions ADD Parts nvarchar(2000) NOT NULL DEFAULT '';
            IF COL_LENGTH(N'ApprovedVersions', N'RestoredFrom') IS NULL ALTER TABLE ApprovedVersions ADD RestoredFrom int NULL;
            IF OBJECT_ID(N'ApprovedHistory') IS NULL CREATE TABLE ApprovedHistory (FileId uniqueidentifier NOT NULL, Number int NOT NULL,
                ApprovedUtc datetime2 NOT NULL, Meta nvarchar(max) NOT NULL, Json nvarchar(max) NOT NULL, CONSTRAINT PK_ApprovedHistory PRIMARY KEY (FileId, Number));
            IF OBJECT_ID(N'Notifications') IS NULL CREATE TABLE Notifications (Id uniqueidentifier NOT NULL PRIMARY KEY, UserId uniqueidentifier NOT NULL,
                Kind nvarchar(40) NOT NULL, Title nvarchar(400) NOT NULL, Text nvarchar(max) NOT NULL, Url nvarchar(400) NOT NULL, [By] nvarchar(200) NOT NULL,
                CreatedUtc datetime2 NOT NULL, ReadUtc datetime2 NULL);
            IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_Notifications_UserId_CreatedUtc') CREATE INDEX IX_Notifications_UserId_CreatedUtc ON Notifications (UserId, CreatedUtc);
            IF OBJECT_ID(N'Settings') IS NULL CREATE TABLE Settings ([Key] nvarchar(100) NOT NULL PRIMARY KEY, Value nvarchar(max) NOT NULL);
            IF COL_LENGTH(N'Files', N'ProjectId') IS NULL ALTER TABLE Files ADD ProjectId uniqueidentifier NULL;
            IF OBJECT_ID(N'Projects') IS NULL CREATE TABLE Projects (Id uniqueidentifier NOT NULL PRIMARY KEY, Json nvarchar(max) NOT NULL);
            IF OBJECT_ID(N'CanvasComments') IS NULL CREATE TABLE CanvasComments (Id uniqueidentifier NOT NULL PRIMARY KEY, FileId uniqueidentifier NOT NULL, Json nvarchar(max) NOT NULL);
            IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_CanvasComments_FileId') CREATE INDEX IX_CanvasComments_FileId ON CanvasComments (FileId);
            IF OBJECT_ID(N'Fonts') IS NULL CREATE TABLE Fonts (Id uniqueidentifier NOT NULL PRIMARY KEY, Family nvarchar(60) NOT NULL, Weight int NOT NULL,
                Style nvarchar(10) NOT NULL, Format nvarchar(10) NOT NULL, Bytes int NOT NULL, UploadedBy nvarchar(200) NOT NULL, CreatedUtc datetime2 NOT NULL, Data varbinary(max) NOT NULL);
            """, ct);
    }

    private async Task<T> With<T>(Func<AtelierDbContext, Task<T>> f, CancellationToken ct)
    {
        await using var db = await factory.CreateDbContextAsync(ct);
        return await f(db);
    }

    public Task<bool> HasUsersAsync(CancellationToken ct = default) => With(db => db.Users.AnyAsync(ct), ct);
    public Task<User?> GetUserAsync(Guid id, CancellationToken ct = default) => With(db => db.Users.AsNoTracking().FirstOrDefaultAsync(u => u.Id == id, ct), ct);
    public Task<User?> FindUserAsync(string userName, CancellationToken ct = default) => With(db => db.Users.AsNoTracking().FirstOrDefaultAsync(u => u.UserName == userName, ct), ct);
    public Task<IReadOnlyList<User>> ListUsersAsync(CancellationToken ct = default) =>
        With(async db => (IReadOnlyList<User>)await db.Users.AsNoTracking().OrderBy(u => u.UserName).ToListAsync(ct), ct);

    public Task SaveUserAsync(User user, CancellationToken ct = default) => With(async db =>
    {
        if (await db.Users.AnyAsync(u => u.Id == user.Id, ct)) db.Users.Update(user); else db.Users.Add(user);
        return await db.SaveChangesAsync(ct);
    }, ct);

    public Task DeleteUserAsync(Guid id, CancellationToken ct = default) => With(db => db.Users.Where(u => u.Id == id).ExecuteDeleteAsync(ct), ct);

    public Task<IReadOnlyList<DesignFile>> ListFilesAsync(CancellationToken ct = default) =>
        With(async db => (IReadOnlyList<DesignFile>)await db.Files.AsNoTracking().ToListAsync(ct), ct);
    public Task<DesignFile?> GetFileAsync(Guid id, CancellationToken ct = default) => With(db => db.Files.AsNoTracking().FirstOrDefaultAsync(f => f.Id == id, ct), ct);

    public Task SaveFileAsync(DesignFile file, CancellationToken ct = default) => With(async db =>
    {
        if (await db.Files.AnyAsync(f => f.Id == file.Id, ct)) db.Files.Update(file); else db.Files.Add(file);
        return await db.SaveChangesAsync(ct);
    }, ct);

    public Task DeleteFileAsync(Guid id, CancellationToken ct = default) => With(async db =>
    {
        await db.Ops.Where(o => o.FileId == id).ExecuteDeleteAsync(ct);
        await db.Snapshots.Where(s => s.FileId == id).ExecuteDeleteAsync(ct);
        await db.Assets.Where(a => a.FileId == id).ExecuteDeleteAsync(ct);
        await db.Libraries.Where(l => l.FileId == id).ExecuteDeleteAsync(ct);
        await db.Approved.Where(a => a.FileId == id).ExecuteDeleteAsync(ct);
        await db.History.Where(a => a.FileId == id).ExecuteDeleteAsync(ct);
        await db.Reviews.Where(r => r.FileId == id).ExecuteDeleteAsync(ct);
        await db.Comments.Where(r => r.FileId == id).ExecuteDeleteAsync(ct);
        return await db.Files.Where(f => f.Id == id).ExecuteDeleteAsync(ct);
    }, ct);

    public Task<(long Version, string Json)?> GetSnapshotAsync(Guid fileId, CancellationToken ct = default) => With(async db =>
        await db.Snapshots.AsNoTracking().Where(s => s.FileId == fileId).Select(s => new { s.Version, s.Json }).FirstOrDefaultAsync(ct) is { } s
            ? ((long, string)?)(s.Version, s.Json) : null, ct);

    public Task SaveSnapshotAsync(Guid fileId, long version, string json, CancellationToken ct = default) => With(async db =>
    {
        await using var tx = await db.Database.BeginTransactionAsync(ct);
        var row = await db.Snapshots.FirstOrDefaultAsync(s => s.FileId == fileId, ct);
        if (row is null) db.Snapshots.Add(new SnapshotRow { FileId = fileId, Version = version, Json = json });
        else { row.Version = version; row.Json = json; }
        await db.SaveChangesAsync(ct);
        await db.Ops.Where(o => o.FileId == fileId && o.Version <= version).ExecuteDeleteAsync(ct);
        await tx.CommitAsync(ct);
        return 0;
    }, ct);

    public Task AppendOpsAsync(Guid fileId, long version, string json, CancellationToken ct = default) => With(db =>
    {
        db.Ops.Add(new OpRow { FileId = fileId, Version = version, Json = json });
        return db.SaveChangesAsync(ct);
    }, ct);

    public Task<IReadOnlyList<(long Version, string Json)>> GetOpsAsync(Guid fileId, long afterVersion, CancellationToken ct = default) => With(async db =>
        (IReadOnlyList<(long, string)>)(await db.Ops.AsNoTracking().Where(o => o.FileId == fileId && o.Version > afterVersion).OrderBy(o => o.Version)
            .Select(o => new { o.Version, o.Json }).ToListAsync(ct)).Select(o => (o.Version, o.Json)).ToList(), ct);

    public Task SaveAssetAsync(Asset asset, CancellationToken ct = default) => With(db => { db.Assets.Add(asset); return db.SaveChangesAsync(ct); }, ct);
    public Task<Asset?> GetAssetAsync(Guid id, CancellationToken ct = default) => With(db => db.Assets.AsNoTracking().FirstOrDefaultAsync(a => a.Id == id, ct), ct);

    public Task<IReadOnlyList<AccessToken>> ListTokensAsync(CancellationToken ct = default) =>
        With(async db => (IReadOnlyList<AccessToken>)await db.Tokens.AsNoTracking().ToListAsync(ct), ct);
    public Task SaveTokenAsync(AccessToken token, CancellationToken ct = default) => With(async db =>
    {
        if (await db.Tokens.AnyAsync(t => t.Id == token.Id, ct)) db.Tokens.Update(token); else db.Tokens.Add(token);
        return await db.SaveChangesAsync(ct);
    }, ct);
    public Task DeleteTokenAsync(Guid id, CancellationToken ct = default) => With(db => db.Tokens.Where(t => t.Id == id).ExecuteDeleteAsync(ct), ct);

    public Task<PublishedLibrary?> GetLibraryAsync(Guid fileId, CancellationToken ct = default) =>
        With(db => db.Libraries.AsNoTracking().FirstOrDefaultAsync(l => l.FileId == fileId, ct), ct);
    public Task SaveLibraryAsync(PublishedLibrary library, CancellationToken ct = default) => With(async db =>
    {
        if (await db.Libraries.AnyAsync(l => l.FileId == library.FileId, ct)) db.Libraries.Update(library); else db.Libraries.Add(library);
        return await db.SaveChangesAsync(ct);
    }, ct);

    public Task<IReadOnlyList<Site>> ListSitesAsync(CancellationToken ct = default) =>
        With(async db => (IReadOnlyList<Site>)await db.Sites.AsNoTracking().OrderBy(x => x.Name).ToListAsync(ct), ct);
    public Task SaveSiteAsync(Site site, CancellationToken ct = default) => With(async db =>
    {
        if (await db.Sites.AnyAsync(x => x.Key == site.Key, ct)) db.Sites.Update(site); else db.Sites.Add(site);
        return await db.SaveChangesAsync(ct);
    }, ct);
    public Task DeleteSiteAsync(string key, CancellationToken ct = default) => With(db => db.Sites.Where(x => x.Key == key).ExecuteDeleteAsync(ct), ct);

    public Task<ApprovedVersion?> GetApprovedAsync(Guid fileId, CancellationToken ct = default) =>
        With(db => db.Approved.AsNoTracking().FirstOrDefaultAsync(a => a.FileId == fileId, ct), ct);
    public Task SaveApprovedAsync(ApprovedVersion approved, CancellationToken ct = default) => With(async db =>
    {
        await using var tx = await db.Database.BeginTransactionAsync(ct);
        // The version being replaced joins the history too (it may date from before history was kept).
        if (await db.Approved.AsNoTracking().FirstOrDefaultAsync(a => a.FileId == approved.FileId, ct) is { } old && old.Number != approved.Number
            && !await db.History.AnyAsync(h => h.FileId == old.FileId && h.Number == old.Number, ct))
            db.History.Add(new HistoryRow { FileId = old.FileId, Number = old.Number, ApprovedUtc = old.ApprovedUtc, Meta = System.Text.Json.JsonSerializer.Serialize(old.Meta(), Document.Json), Json = old.Json });
        if (await db.Approved.AnyAsync(a => a.FileId == approved.FileId, ct)) db.Approved.Update(approved); else db.Approved.Add(approved);
        await db.History.Where(h => h.FileId == approved.FileId && h.Number == approved.Number).ExecuteDeleteAsync(ct);
        db.History.Add(new HistoryRow { FileId = approved.FileId, Number = approved.Number, ApprovedUtc = approved.ApprovedUtc,
            Meta = System.Text.Json.JsonSerializer.Serialize(approved.Meta(), Document.Json), Json = approved.Json });
        var n = await db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
        return n;
    }, ct);

    public Task<IReadOnlyList<ApprovedVersion>> ListApprovedAsync(Guid fileId, CancellationToken ct = default) => With(async db =>
    {
        var list = (await db.History.AsNoTracking().Where(h => h.FileId == fileId).OrderByDescending(h => h.Number).Select(h => h.Meta).ToListAsync(ct))
            .Select(m => System.Text.Json.JsonSerializer.Deserialize<ApprovedVersion>(m, Document.Json)!).ToList();
        if (await db.Approved.AsNoTracking().FirstOrDefaultAsync(a => a.FileId == fileId, ct) is { } latest && list.All(x => x.Number != latest.Number)) list.Insert(0, latest.Meta());
        return (IReadOnlyList<ApprovedVersion>)list;
    }, ct);

    public Task<ApprovedVersion?> GetApprovedAsync(Guid fileId, int number, CancellationToken ct = default) => With(async db =>
    {
        if (await db.History.AsNoTracking().FirstOrDefaultAsync(h => h.FileId == fileId && h.Number == number, ct) is { } h)
        {
            var a = System.Text.Json.JsonSerializer.Deserialize<ApprovedVersion>(h.Meta, Document.Json)!;
            a.Json = h.Json;
            return a;
        }
        return await db.Approved.AsNoTracking().FirstOrDefaultAsync(a => a.FileId == fileId && a.Number == number, ct);
    }, ct);

    public Task<IReadOnlyList<Notification>> ListNotificationsAsync(Guid userId, int take, CancellationToken ct = default) => With(async db =>
        (IReadOnlyList<Notification>)await db.Notifications.AsNoTracking().Where(n => n.UserId == userId).OrderByDescending(n => n.CreatedUtc).Take(take).ToListAsync(ct), ct);

    public Task SaveNotificationsAsync(IReadOnlyList<Notification> notifications, CancellationToken ct = default) => With(async db =>
    {
        db.Notifications.AddRange(notifications);
        return await db.SaveChangesAsync(ct);
    }, ct);

    public Task MarkNotificationsReadAsync(Guid userId, IReadOnlyCollection<Guid>? ids, CancellationToken ct = default) => With(db =>
        db.Notifications.Where(n => n.UserId == userId && n.ReadUtc == null && (ids == null || ids.Contains(n.Id)))
            .ExecuteUpdateAsync(u => u.SetProperty(n => n.ReadUtc, DateTime.UtcNow), ct), ct);

    public Task<IReadOnlyList<Webhook>> ListWebhooksAsync(CancellationToken ct = default) => With(async db =>
        await db.Settings.AsNoTracking().FirstOrDefaultAsync(x => x.Key == "webhooks", ct) is { } row
            ? (IReadOnlyList<Webhook>)(System.Text.Json.JsonSerializer.Deserialize<List<Webhook>>(row.Value, Document.Json) ?? []) : [], ct);

    public Task SaveWebhooksAsync(IReadOnlyList<Webhook> webhooks, CancellationToken ct = default) => With(async db =>
    {
        var json = System.Text.Json.JsonSerializer.Serialize(webhooks, Document.Json);
        var row = await db.Settings.FirstOrDefaultAsync(x => x.Key == "webhooks", ct);
        if (row is null) db.Settings.Add(new SettingRow { Key = "webhooks", Value = json }); else row.Value = json;
        return await db.SaveChangesAsync(ct);
    }, ct);

    public Task<IReadOnlyList<CommentThread>> ListCommentsAsync(Guid fileId, CancellationToken ct = default) => With(async db =>
        (IReadOnlyList<CommentThread>)(await db.Comments.AsNoTracking().Where(c => c.FileId == fileId).Select(c => c.Json).ToListAsync(ct))
            .Select(j => System.Text.Json.JsonSerializer.Deserialize<CommentThread>(j, Document.Json)!).ToList(), ct);
    public Task<CommentThread?> GetCommentAsync(Guid fileId, Guid id, CancellationToken ct = default) => With(async db =>
        await db.Comments.AsNoTracking().Where(c => c.Id == id && c.FileId == fileId).Select(c => c.Json).FirstOrDefaultAsync(ct) is { } j
            ? System.Text.Json.JsonSerializer.Deserialize<CommentThread>(j, Document.Json) : null, ct);
    public Task SaveCommentAsync(CommentThread thread, CancellationToken ct = default) => With(async db =>
    {
        var json = System.Text.Json.JsonSerializer.Serialize(thread, Document.Json);
        var row = await db.Comments.FirstOrDefaultAsync(c => c.Id == thread.Id, ct);
        if (row is null) db.Comments.Add(new CommentRow { Id = thread.Id, FileId = thread.FileId, Json = json }); else row.Json = json;
        return await db.SaveChangesAsync(ct);
    }, ct);
    public Task DeleteCommentAsync(Guid fileId, Guid id, CancellationToken ct = default) => With(db => db.Comments.Where(c => c.Id == id && c.FileId == fileId).ExecuteDeleteAsync(ct), ct);

    public Task<IReadOnlyList<BrandFont>> ListFontsAsync(CancellationToken ct = default) => With(async db =>
        (IReadOnlyList<BrandFont>)await db.Fonts.AsNoTracking().OrderBy(f => f.Family).ThenBy(f => f.Weight).ThenBy(f => f.Style)
            .Select(f => new BrandFont { Id = f.Id, Family = f.Family, Weight = f.Weight, Style = f.Style, Format = f.Format, Bytes = f.Bytes, UploadedBy = f.UploadedBy, CreatedUtc = f.CreatedUtc })
            .ToListAsync(ct), ct);
    public Task<BrandFont?> GetFontAsync(Guid id, CancellationToken ct = default) => With(db => db.Fonts.AsNoTracking().FirstOrDefaultAsync(f => f.Id == id, ct), ct);
    public Task SaveFontAsync(BrandFont font, CancellationToken ct = default) => With(async db =>
    {
        if (await db.Fonts.AnyAsync(f => f.Id == font.Id, ct)) db.Fonts.Update(font); else db.Fonts.Add(font);
        return await db.SaveChangesAsync(ct);
    }, ct);
    public Task DeleteFontAsync(Guid id, CancellationToken ct = default) => With(db => db.Fonts.Where(f => f.Id == id).ExecuteDeleteAsync(ct), ct);

    public Task<IReadOnlyList<Project>> ListProjectsAsync(CancellationToken ct = default) => With(async db =>
        (IReadOnlyList<Project>)(await db.Projects.AsNoTracking().Select(r => r.Json).ToListAsync(ct))
            .Select(j => System.Text.Json.JsonSerializer.Deserialize<Project>(j, Document.Json)!).OrderBy(x => x.Name, StringComparer.CurrentCultureIgnoreCase).ToList(), ct);
    public Task SaveProjectAsync(Project project, CancellationToken ct = default) => With(async db =>
    {
        var json = System.Text.Json.JsonSerializer.Serialize(project, Document.Json);
        var row = await db.Projects.FirstOrDefaultAsync(r => r.Id == project.Id, ct);
        if (row is null) db.Projects.Add(new ProjectRow { Id = project.Id, Json = json }); else row.Json = json;
        return await db.SaveChangesAsync(ct);
    }, ct);
    public Task DeleteProjectAsync(Guid id, CancellationToken ct = default) => With(async db =>
    {
        await db.Files.Where(f => f.ProjectId == id).ExecuteUpdateAsync(s => s.SetProperty(f => f.ProjectId, (Guid?)null), ct);
        return await db.Projects.Where(r => r.Id == id).ExecuteDeleteAsync(ct);
    }, ct);

    public Task<IReadOnlyList<Review>> ListReviewsAsync(Guid? fileId, CancellationToken ct = default) => With(async db =>
        (IReadOnlyList<Review>)(await db.Reviews.AsNoTracking().Where(r => fileId == null || r.FileId == fileId).OrderByDescending(r => r.UpdatedUtc).Select(r => r.Json).ToListAsync(ct))
            .Select(j => System.Text.Json.JsonSerializer.Deserialize<Review>(j, Document.Json)!).ToList(), ct);
    public Task<Review?> GetReviewAsync(Guid id, CancellationToken ct = default) => With(async db =>
        await db.Reviews.AsNoTracking().Where(r => r.Id == id).Select(r => r.Json).FirstOrDefaultAsync(ct) is { } j ? System.Text.Json.JsonSerializer.Deserialize<Review>(j, Document.Json) : null, ct);
    public Task SaveReviewAsync(Review review, CancellationToken ct = default) => With(async db =>
    {
        var json = System.Text.Json.JsonSerializer.Serialize(review, Document.Json);
        var row = await db.Reviews.FirstOrDefaultAsync(r => r.Id == review.Id, ct);
        if (row is null) db.Reviews.Add(new ReviewRow { Id = review.Id, FileId = review.FileId, UpdatedUtc = review.UpdatedUtc, Json = json });
        else { row.UpdatedUtc = review.UpdatedUtc; row.Json = json; }
        return await db.SaveChangesAsync(ct);
    }, ct);
}
