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

