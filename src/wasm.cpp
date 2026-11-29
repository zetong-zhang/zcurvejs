// A plain C ABI over the analysis core, so the same C++ can be compiled for the
// browser with Emscripten.  Nothing here knows about Node or about JavaScript:
// every function takes arrays of numbers and writes into a buffer the caller
// allocated.
#include <algorithm>
#include <cstddef>
#include <cstdlib>
#include <vector>

#include "zcurve/zcurve.hpp"

#ifdef __EMSCRIPTEN__
#include <emscripten/emscripten.h>
#define ZC_EXPORT extern "C" EMSCRIPTEN_KEEPALIVE
#else
#define ZC_EXPORT extern "C"
#endif

ZC_EXPORT double* zc_alloc(std::size_t count) {
    return static_cast<double*>(std::malloc(count * sizeof(double)));
}

ZC_EXPORT void zc_free(double* pointer) {
    std::free(pointer);
}

// Fill `out` with `length` values of one component.
ZC_EXPORT int zc_profile(const char* sequence, std::size_t length, int component, int prime,
                         double* out) {
    if (component < 0 || component >= zcurve::kCount) {
        return -1;
    }
    zcurve::build_profile(sequence, length, component, prime != 0, out);
    return 0;
}

// Islands as triples (start, end, slope).  Returns how many were found, which
// may be more than `capacity`; only `capacity` were written.
ZC_EXPORT int zc_islands(const double* values, std::size_t length, std::size_t window,
                         double sigma, double min_r, double* filtered, double* out,
                         std::size_t capacity) {
    const std::vector<zcurve::Island> islands =
        zcurve::find_islands(values, length, window, sigma, min_r, filtered);
    const std::size_t written = std::min(islands.size(), capacity);
    for (std::size_t i = 0; i < written; ++i) {
        out[3 * i] = static_cast<double>(islands[i].start);
        out[3 * i + 1] = static_cast<double>(islands[i].end);
        out[3 * i + 2] = islands[i].slope;
    }
    return static_cast<int>(islands.size());
}

// The k-mer parameters, `phases * 3 * 4^(k-1)` values.
ZC_EXPORT int zc_params(const char* sequence, std::size_t length, std::size_t k,
                        std::size_t phases, double divisor, double* out) {
    if (k < 1 || k > 6 || (phases != 1 && phases != 3)) {
        return -1;
    }
    zcurve::kmer_params(sequence, length, k, phases, divisor, out);
    return 0;
}
