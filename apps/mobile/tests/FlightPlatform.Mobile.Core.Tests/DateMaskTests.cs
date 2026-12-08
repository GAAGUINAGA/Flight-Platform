using FlightPlatform.Mobile.Core.Purchase;
using Xunit;

namespace FlightPlatform.Mobile.Core.Tests;

public class DateMaskTests
{
    // Simula al usuario: edita el texto en la posición del cursor y deja que la máscara lo corrija, como el campo real.
    private static (string Text, int Cursor) Type(string text, int cursor, string typed)
    {
        foreach (var c in typed)
        {
            var edited = text[..cursor] + c + text[cursor..];
            var r = DateMask.Apply(edited, cursor + 1);
            Assert.InRange(r.Cursor, 0, r.Text.Length);
            (text, cursor) = (r.Text, r.Cursor);
        }
        return (text, cursor);
    }

    [Fact]
    public void DigitByDigit_BuildsTheDateAndKeepsTheCursorAtTheEnd()
    {
        var (text, cursor) = Type("", 0, "19900314");
        Assert.Equal("1990-03-14", text); Assert.Equal(10, cursor);
    }

    [Fact]
    public void TheCrashCase_YearThenFirstMonthDigit_IsSafe()
    {
        var (text, cursor) = Type("", 0, "1990");
        Assert.Equal("1990", text);
        (text, cursor) = Type(text, cursor, "0");
        Assert.Equal("1990-0", text); Assert.Equal(6, cursor);
    }

    [Fact]
    public void DeletingTheLastDigit_ReformatsWithCursorInRange()
    {
        var r = DateMask.Apply("1990-03-1", 9);
        Assert.Equal("1990-03-1", r.Text); Assert.Equal(9, r.Cursor);
    }

    [Fact]
    public void DeletingAcrossADash_RemovesTheDigitBeforeIt()
    {
        // «1990-03-14», cursor justo después del guion (posición 8): Backspace borra el guion → «1990-0314». La máscara lo repone y el cursor queda tras «1990-03».
        var r = DateMask.Apply("1990-0314", 7);
        Assert.Equal("1990-03-14", r.Text); Assert.Equal(7, r.Cursor);
    }

    [Fact]
    public void DeletingTheDashRightAfterYear_KeepsAllDigits()
    {
        var r = DateMask.Apply("19900", 4);   // era «1990-0», el usuario borró el guion
        Assert.Equal("1990-0", r.Text); Assert.Equal(4, r.Cursor);
    }

    [Fact]
    public void Paste_FormattedDate_IsUnchanged()
    {
        var r = DateMask.Apply("1990-03-14", 10);
        Assert.Equal("1990-03-14", r.Text); Assert.Equal(10, r.Cursor);
    }

    [Theory]
    [InlineData("", 0)]
    [InlineData(null, 5)]
    [InlineData("abc", 3)]
    [InlineData("🙂🙂🙂", 2)]
    [InlineData("١٩٩٠", 4)]                 // dígitos árabes: no son ASCII, se descartan
    [InlineData("--//  ", 3)]
    public void Garbage_ProducesEmptyTextAndCursorZero(string? pasted, int cursor)
    {
        var r = DateMask.Apply(pasted, cursor);
        Assert.Equal("", r.Text); Assert.Equal(0, r.Cursor);
    }

    [Fact]
    public void Paste_MixedGarbageWithDigits_KeepsOnlyEightDigits()
    {
        var r = DateMask.Apply("fecha: 1990/03/14 y 99999", 25);
        Assert.Equal("1990-03-14", r.Text); Assert.Equal(10, r.Cursor);
    }

    [Theory]
    [InlineData(-5)]
    [InlineData(0)]
    [InlineData(3)]
    [InlineData(999)]
    public void Cursor_IsAlwaysInsideTheText_WhateverTheInput(int cursor)
    {
        foreach (var text in new[] { "", "1", "19900314", "1990-03-14", "x1y9z", "1990-03-14999" })
        {
            var r = DateMask.Apply(text, cursor);
            Assert.InRange(r.Cursor, 0, r.Text.Length);
            Assert.True(r.Text.Length <= 10);
        }
    }

    [Fact]
    public void TypingInTheMiddle_KeepsTheCursorAfterTheTypedDigit()
    {
        // «1990-03-14» con el cursor entre «1990-0» y «3-14»: se escribe un 2 → «1990-023-14» → se recompone y el cursor queda tras el 2.
        var edited = "1990-0" + "2" + "3-14";
        var r = DateMask.Apply(edited, 7);
        Assert.Equal("1990-02-31", r.Text); // el 8.º dígito desplazado se descarta: mismo comportamiento que la web (máximo 8 dígitos)
        Assert.Equal(7, r.Cursor);
    }

    [Fact]
    public void Idempotent_ApplyingTwiceChangesNothing()
    {
        foreach (var raw in new[] { "19900314", "1990-0314", "1", "1990", "19900", "x" })
        {
            var once = DateMask.Apply(raw, raw.Length);
            var twice = DateMask.Apply(once.Text, once.Cursor);
            Assert.Equal(once, twice);
        }
    }
}
