using FlightPlatform.Mobile.Core.Bff;
using FlightPlatform.Mobile.Core.Common;
using FlightPlatform.Mobile.Core.ViewModels;
using Microsoft.Extensions.Time.Testing;

namespace FlightPlatform.Mobile.Core.Tests;

public class ShapeRulesTests
{
    [Theory]
    [InlineData("ana@example.com", true)] [InlineData(" ana@example.com ", true)] [InlineData("a.b+c@sub.example.ec", true)]
    [InlineData("ana", false)] [InlineData("ana@", false)] [InlineData("ana@example", false)] [InlineData("", false)] [InlineData(null, false)]
    public void EmailShape(string? value, bool expected) => Assert.Equal(expected, ShapeRules.IsEmail(value));

    [Theory]
    [InlineData("UIO", true)] [InlineData("gye", true)] [InlineData(" lim ", true)] [InlineData("UI", false)] [InlineData("UIOO", false)] [InlineData("U1O", false)]
    public void IataShape(string value, bool expected) => Assert.Equal(expected, ShapeRules.IsIata(value));

    [Fact] public void NormalizesCodesAndEmails() { Assert.Equal("UIO", ShapeRules.NormalizeIata(" uio ")); Assert.Equal("a@b.co", ShapeRules.NormalizeEmail(" a@b.co ")); }

    /// <summary>La forma local nunca es más estricta que el servidor: acepta nombres de correo y dominios que Zod 4 acepta.</summary>
    [Theory]
    [InlineData("o'neil@example.com")] [InlineData("a-b_c@exa-mple.co.uk")] [InlineData("ñandú@example.com")]
    public void TheLocalShapeAcceptsWhatTheServerAccepts(string email) => Assert.True(ShapeRules.IsEmail(email));
}

public class AppConfigTests
{
    [Fact] public void ACompleteConfigIsValid() => Assert.True(T.Config().IsComplete);
    [Theory]
    [InlineData("", "https://x.supabase.co", "k")] [InlineData("http://bff", "", "k")] [InlineData("http://bff", "https://x.supabase.co", "")] [InlineData("no-es-url", "https://x.supabase.co", "k")]
    public void AnIncompleteConfigIsDetected(string bff, string supabase, string key) => Assert.False(new AppConfig(bff, supabase, key, "0.1.0").IsComplete);

    [Fact]
    public void AServiceRoleKeyIsDetectedAndRefused()
    {
        var serviceRole = FlightPlatform.Mobile.Core.Auth.JwtClaims.Encode(new { role = "service_role", iss = "supabase" });
        var anon = FlightPlatform.Mobile.Core.Auth.JwtClaims.Encode(new { role = "anon", iss = "supabase" });
        Assert.True(new AppConfig("http://b", "https://x.supabase.co", serviceRole, "1").LooksLikeServiceRoleKey);
        Assert.False(new AppConfig("http://b", "https://x.supabase.co", anon, "1").LooksLikeServiceRoleKey);
        Assert.False(new AppConfig("http://b", "https://x.supabase.co", "sb_publishable_xxx", "1").LooksLikeServiceRoleKey);
    }
}

public class SearchViewModelTests
{
    private sealed class FakeBff(Func<SearchRequest, Task<SearchResponse>> search) : IBffClient
    {
        public List<(SearchRequest Request, string? Correlation)> Searches { get; } = [];
        public Task<SearchResponse> SearchAsync(SearchRequest request, string? correlationId = null, CancellationToken ct = default) { Searches.Add((request, correlationId)); return search(request); }
        public Task<HealthResponse> HealthAsync(bool deep, CancellationToken ct = default) => throw new NotSupportedException();
        public Task<PublicConfig> GetConfigAsync(CancellationToken ct = default) => throw new NotSupportedException();
        public Task<FlightStatus> FlightStatusAsync(string flightNumber, DateOnly date, CancellationToken ct = default) => throw new NotSupportedException();
        public Task<MeResponse> MeAsync(CancellationToken ct = default) => throw new NotSupportedException();
    }

    private static Offer SampleOffer() => new("o1", new Airline("GA", "GabatAIR"),
        [new ItineraryOption("i1", 95, 0, [new FlightSegment("s1", "GA101", new("UIO", DateTimeOffset.Parse("2027-01-10T10:00:00-05:00"), null), new("GYE", DateTimeOffset.Parse("2027-01-10T11:35:00-05:00"), null), null, "GA", "GA", null, 95, null)], [])],
        new Money("USD", "120.00"));

    private static (SearchViewModel Vm, FakeBff Bff, FakeTimeProvider Time) Make(Func<SearchRequest, Task<SearchResponse>> search)
    {
        var time = T.Time(); var tracker = new FirstContactTracker(time); tracker.MarkOk();
        var bff = new FakeBff(search);
        var vm = new SearchViewModel(bff, new ReadRunner(time, tracker, jitter: () => 0.5), time) { DepartureDate = time.GetLocalNow().DateTime.AddDays(3) };
        return (vm, bff, time);
    }

    [Fact]
    public async Task ASearchShowsRowsWithTimesInTheAirportOffset()
    {
        var (vm, bff, _) = Make(_ => Task.FromResult(new SearchResponse(1, [SampleOffer()])));
        await vm.SearchCommand.ExecuteAsync(null);
        var row = Assert.Single(vm.Results);
        Assert.Equal("UIO → GYE", row.Route); Assert.Equal("10:00 → 11:35", row.Times); Assert.Equal("USD 120.00", row.Price);
        Assert.Contains("1 h 35 min", row.Details); Assert.Contains("Directo", row.Details); Assert.Equal(LoadStage.Idle, vm.Stage);
        var (request, correlation) = Assert.Single(bff.Searches);
        Assert.Equal("UIO", request.Itineraries[0].Origin); Assert.False(string.IsNullOrEmpty(correlation));
    }

    [Fact]
    public async Task NoResultsShowsAFriendlyMessageNotAnError()
    {
        var (vm, _, _) = Make(_ => Task.FromResult(new SearchResponse(0, [])));
        await vm.SearchCommand.ExecuteAsync(null);
        Assert.Equal(Texts.NoResults, vm.EmptyMessage); Assert.Null(vm.ErrorMessage);
    }

    [Theory]
    [InlineData("UI", "GYE")] [InlineData("UIO", "UIO")] [InlineData("1IO", "GYE")]
    public async Task ShapeValidationBlocksBadCodesWithoutCallingTheBff(string origin, string destination)
    {
        var (vm, bff, _) = Make(_ => throw new InvalidOperationException());
        vm.Origin = origin; vm.Destination = destination;
        await vm.SearchCommand.ExecuteAsync(null);
        Assert.NotNull(vm.ValidationMessage); Assert.Empty(bff.Searches);
    }

    [Fact]
    public async Task APastDateIsRejectedLocally()
    {
        var (vm, bff, time) = Make(_ => throw new InvalidOperationException());
        vm.DepartureDate = time.GetLocalNow().DateTime.AddDays(-1);
        await vm.SearchCommand.ExecuteAsync(null);
        Assert.Contains("fecha", vm.ValidationMessage); Assert.Empty(bff.Searches);
    }

    [Fact]
    public async Task AServerErrorShowsItsMessageAndOffersRetryOnlyWhenRetryable()
    {
        var (vm, _, time) = Make(_ => throw new BffException("VALIDATION_FAILED", "VALIDATION", "Revisa los datos ingresados.", false));
        await vm.SearchCommand.ExecuteAsync(null);
        Assert.Equal(LoadStage.Failed, vm.Stage); Assert.Equal("Revisa los datos ingresados.", vm.ErrorMessage); Assert.False(vm.CanRetry);

        var (vm2, _, time2) = Make(_ => throw new BffException("RATE_LIMIT_EXCEEDED", "RATE_LIMITED", "Espera.", true, 1));
        var task = vm2.SearchCommand.ExecuteAsync(null);
        await T.Drive(task.ContinueWith(_ => 0), time2);
        Assert.True(vm2.CanRetry); Assert.Equal(LoadStage.Failed, vm2.Stage);
        _ = time;
    }

    [Fact]
    public async Task APriceNeverTravelsInTheRequest()
    {
        var (vm, bff, _) = Make(_ => Task.FromResult(new SearchResponse(0, [])));
        await vm.SearchCommand.ExecuteAsync(null);
        var json = System.Text.Json.JsonSerializer.Serialize(bff.Searches[0].Request, BffClient.Json);
        Assert.DoesNotContain("price", json, StringComparison.OrdinalIgnoreCase); Assert.DoesNotContain("amount", json, StringComparison.OrdinalIgnoreCase);
    }
}
