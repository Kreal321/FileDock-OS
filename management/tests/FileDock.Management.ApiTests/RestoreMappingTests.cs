using System.Net;
using System.Net.Http.Json;
using FileDock.Management.Domain.Admins;
using FileDock.Management.Domain.Setup;
using FileDock.Management.Domain.Tokens;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;

namespace FileDock.Management.ApiTests;

public sealed class RestoreMappingTests
{
    [Fact]
    public async Task MappingRequiresSessionCsrfAndTheCurrentRestore()
    {
        using var factory = new WebApplicationFactory<Program>().WithWebHostBuilder(b =>
        {
            b.UseSetting("Core:Optional", "true");
            b.UseSetting("Database:Path", Path.Combine(Path.GetTempPath(), "fd-restore-" + Guid.NewGuid().ToString("N"), "app.db"));
            b.UseSetting("Kestrel:HttpPort", "0"); b.UseSetting("Logging:LogLevel:Default", "Warning");
        });
        using var client = factory.CreateClient();
        using var scope = factory.Services.CreateScope();
        var admin = await scope.ServiceProvider.GetRequiredService<AdminService>().CreateAsync("restore-admin", "test-only");
        await scope.ServiceProvider.GetRequiredService<SetupCodeService>().MarkCompleteAsync();
        var body = new { restoreOperationId = "unrelated", mappings = Array.Empty<object>() };
        Assert.Equal(HttpStatusCode.Unauthorized, (await client.PostAsJsonAsync("/api/v1/restore/pool-mappings", body)).StatusCode);
        var token = await scope.ServiceProvider.GetRequiredService<ApiTokenService>().CreateAsync("mapping-token", "Full", admin.Id, null);
        client.DefaultRequestHeaders.Authorization = new("Bearer", token.Token);
        Assert.Equal(HttpStatusCode.Forbidden, (await client.PostAsJsonAsync("/api/v1/restore/pool-mappings", body)).StatusCode);
        client.DefaultRequestHeaders.Authorization = null;
        var login = await client.PostAsJsonAsync("/api/v1/auth/sign-in", new { username = "restore-admin", password = "test-only" });
        login.EnsureSuccessStatusCode();
        Assert.Equal(HttpStatusCode.Forbidden, (await client.PostAsJsonAsync("/api/v1/restore/pool-mappings", body)).StatusCode);
        var csrf = login.Headers.GetValues("Set-Cookie").Single(c => c.StartsWith("fd_http_csrf=", StringComparison.Ordinal)).Split(';')[0].Split('=', 2)[1];
        client.DefaultRequestHeaders.Add("X-CSRF-Token", csrf);
        var mismatch = await client.PostAsJsonAsync("/api/v1/restore/pool-mappings", body);
        Assert.Equal(HttpStatusCode.Conflict, mismatch.StatusCode);
        Assert.Contains("restore.operation_mismatch", await mismatch.Content.ReadAsStringAsync(), StringComparison.Ordinal);
    }
}
