// Compiled only when AtelierOffline=true. Mirrors the small part of xUnit the tests use, so the same
// test files run without NuGet. With NuGet available, the real xUnit packages are used instead.
using System.Reflection;

namespace Xunit
{
    [AttributeUsage(AttributeTargets.Method)]
    public class FactAttribute : Attribute { }

    [AttributeUsage(AttributeTargets.Method)]
    public sealed class TheoryAttribute : FactAttribute { }

    [AttributeUsage(AttributeTargets.Method, AllowMultiple = true)]
    public sealed class InlineDataAttribute(params object?[] data) : Attribute
    {
        public object?[] Data { get; } = data;
    }

    public sealed class AssertException(string message) : Exception(message);

    public static class Assert
    {
        public static void True(bool condition, string? message = null) { if (!condition) throw new AssertException(message ?? "Expected true."); }
        public static void False(bool condition, string? message = null) { if (condition) throw new AssertException(message ?? "Expected false."); }
        public static void InRange<T>(T actual, T low, T high) where T : IComparable<T>
        { if (actual.CompareTo(low) < 0 || actual.CompareTo(high) > 0) throw new AssertException($"Expected {actual} to be between {low} and {high}."); }
        public static void Equal<T>(T expected, T actual)
        {
            if (expected is System.Collections.IEnumerable e1 && actual is System.Collections.IEnumerable a1 && expected is not string)
            {
                var x = e1.Cast<object?>().ToList(); var y = a1.Cast<object?>().ToList();
                if (!x.SequenceEqual(y)) throw new AssertException($"Expected: [{string.Join(", ", x)}]\nActual:   [{string.Join(", ", y)}]");
                return;
            }
            if (!EqualityComparer<T>.Default.Equals(expected, actual)) throw new AssertException($"Expected: {expected}\nActual:   {actual}");
        }
        public static void NotEqual<T>(T expected, T actual)
        {
            if (EqualityComparer<T>.Default.Equals(expected, actual)) throw new AssertException($"Did not expect: {actual}");
        }
        public static void Null(object? value) { if (value is not null) throw new AssertException($"Expected null, got {value}."); }
        public static T NotNull<T>(T? value) where T : class => value ?? throw new AssertException("Expected a value, got null.");
        public static void Contains(string expected, string actual) { if (!actual.Contains(expected)) throw new AssertException($"'{actual}' does not contain '{expected}'."); }
        public static void DoesNotContain(string expected, string actual) { if (actual.Contains(expected)) throw new AssertException($"'{actual}' contains '{expected}'."); }
        public static void Contains<T>(T expected, IEnumerable<T> collection) { if (!collection.Contains(expected)) throw new AssertException($"Collection does not contain {expected}."); }
        public static void DoesNotContain<T>(T expected, IEnumerable<T> collection) { if (collection.Contains(expected)) throw new AssertException($"Collection contains {expected}."); }
        public static void Empty<T>(IEnumerable<T> collection) { if (collection.Any()) throw new AssertException("Expected an empty collection."); }
        public static T Single<T>(IEnumerable<T> collection) { var l = collection.ToList(); return l.Count == 1 ? l[0] : throw new AssertException($"Expected one item, found {l.Count}."); }
        public static void Contains<T>(IEnumerable<T> collection, Predicate<T> filter) { if (!collection.Any(x => filter(x))) throw new AssertException("No item matches the filter."); }
        public static void DoesNotContain<T>(IEnumerable<T> collection, Predicate<T> filter) { if (collection.Any(x => filter(x))) throw new AssertException("An item matches the filter."); }
        public static T Single<T>(IEnumerable<T> collection, Predicate<T> filter) => Single(collection.Where(x => filter(x)));
        public static void Contains<TKey, TValue>(TKey key, IReadOnlyDictionary<TKey, TValue> dictionary) { if (!dictionary.ContainsKey(key)) throw new AssertException($"Dictionary lacks key {key}."); }
        public static void StartsWith(string expected, string? actual) { if (actual is null || !actual.StartsWith(expected)) throw new AssertException($"'{actual}' does not start with '{expected}'."); }
        public static void NotEmpty<T>(IEnumerable<T> collection) { if (!collection.Any()) throw new AssertException("Expected a non-empty collection."); }
        public static void All<T>(IEnumerable<T> collection, Action<T> check) { foreach (var x in collection) check(x); }
        public static T Throws<T>(Action action) where T : Exception
        {
            try { action(); }
            catch (T ex) { return ex; }
            catch (Exception ex) { throw new AssertException($"Expected {typeof(T).Name}, got {ex.GetType().Name}: {ex.Message}"); }
            throw new AssertException($"Expected {typeof(T).Name}, but nothing was thrown.");
        }
        public static async Task<T> ThrowsAsync<T>(Func<Task> action) where T : Exception
        {
            try { await action(); }
            catch (T ex) { return ex; }
            catch (Exception ex) { throw new AssertException($"Expected {typeof(T).Name}, got {ex.GetType().Name}: {ex.Message}"); }
            throw new AssertException($"Expected {typeof(T).Name}, but nothing was thrown.");
        }
    }
}

namespace Atelier.Tests.Offline
{
    public static class Runner
    {
        public static async Task<int> Main()
        {
            var tests = typeof(Runner).Assembly.GetTypes()
                .SelectMany(t => t.GetMethods().Where(m => m.GetCustomAttribute<Xunit.FactAttribute>() != null).Select(m => (t, m)))
                .OrderBy(x => x.t.Name).ThenBy(x => x.m.Name)
                // ATELIER_TEST_FILTER=WebsiteTests runs only the tests whose class or method name contains it.
                .Where(x => Environment.GetEnvironmentVariable("ATELIER_TEST_FILTER") is not { Length: > 0 } f || $"{x.t.Name}.{x.m.Name}".Contains(f, StringComparison.OrdinalIgnoreCase))
                .ToList();
            var failed = 0;
            var cases = tests.SelectMany(x => x.m.GetCustomAttributes<Xunit.InlineDataAttribute>().Any()
                ? x.m.GetCustomAttributes<Xunit.InlineDataAttribute>().Select(d => (x.t, x.m, args: d.Data))
                : [(x.t, x.m, args: (object?[]?)null)]).ToList();
            foreach (var (type, method, args) in cases)
            {
                var name = $"{type.Name}.{method.Name}" + (args is null ? "" : "(" + string.Join(", ", args) + ")");
                try
                {
                    var instance = Activator.CreateInstance(type);
                    var result = method.Invoke(instance, args);
                    if (result is Task task) await task;
                    (instance as IDisposable)?.Dispose();
                    Console.WriteLine($"  PASS  {name}");
                }
                catch (Exception ex)
                {
                    failed++;
                    var inner = ex is TargetInvocationException { InnerException: { } i } ? i : ex;
                    Console.WriteLine($"  FAIL  {name}\n        {inner.GetType().Name}: {inner.Message.Replace("\n", "\n        ")}");
                    var at = inner.StackTrace?.Split('\n').FirstOrDefault(l => l.Contains(".cs:line") && !l.Contains("XunitShim"));
                    if (at != null) Console.WriteLine("        " + at.Trim());
                }
            }
            Console.WriteLine($"\n{cases.Count - failed} passed, {failed} failed, {cases.Count} total");
            return failed == 0 ? 0 : 1;
        }
    }
}
