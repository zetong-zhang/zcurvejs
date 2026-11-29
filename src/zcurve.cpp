// zcurvepy -- cumulative Z-curve component profiles and Z-island detection.
#include "zcurve/zcurve.hpp"

#include <algorithm>
#include <array>
#include <cmath>

namespace zcurve {
namespace {

// The accepted alphabet and, per character, the bits of the bases it stands for
// (A, C, G, T = 1, 2, 4, 8).  The two arrays are indexed by the same position.
constexpr char kAlphabet[] = "ACGTURYSWKMBDHVN-.~*";
constexpr unsigned char kMasks[] = {
    0x1, 0x2, 0x4, 0x8, 0x8, 0x5, 0xA, 0x6, 0x9, 0xC,
    0x3, 0xE, 0xD, 0xB, 0x7, 0xF, 0xF, 0xF, 0xF, 0xF};
constexpr std::size_t kAlphabetSize = sizeof(kAlphabet) - 1;  // without '\0'

// Increment of each component for one base.
constexpr double kSteps[4][kCount] = {
    {+1.0, +1.0, +1.0, +1.0, 0.0},  // A
    {-1.0, +1.0, -1.0, 0.0, -1.0},  // C
    {+1.0, -1.0, -1.0, 0.0, +1.0},  // G
    {-1.0, -1.0, +1.0, -1.0, 0.0},  // T
};

constexpr int popcount(unsigned char mask) {
    return ((mask >> 0) & 1) + ((mask >> 1) & 1) + ((mask >> 2) & 1) + ((mask >> 3) & 1);
}

// Lowercase form of an ASCII letter; identity for anything else.
constexpr char fold(char byte) {
    return (byte >= 'A' && byte <= 'Z') ? static_cast<char>(byte | 0x20) : byte;
}

// Everything is resolved at start-up, so the hot loop needs no decoding, no case
// folding and no branching: `rows[byte][component]` is already the mean
// increment of that component for that character.  A byte outside the alphabet
// has no bases and therefore contributes zero, exactly like `N`.
//
// `share` holds the same information for the *k-mer context*: how likely a
// character is to be each of A, C, G and T, i.e. the uniform distribution over
// the bases it stands for.  An unknown base is equally likely to be any of the
// four; `single` is the base index when there is only one possibility and -1
// otherwise, which is the fast path for ordinary sequence.
struct Tables {
    std::array<std::array<double, kCount>, 256> rows{};
    std::array<std::array<double, 4>, 256> share{};
    std::array<int, 256> single{};

    Tables() {
        std::array<unsigned char, 256> mask{};
        for (std::size_t i = 0; i < kAlphabetSize; ++i) {
            mask[static_cast<unsigned char>(kAlphabet[i])] = kMasks[i];
            mask[static_cast<unsigned char>(fold(kAlphabet[i]))] = kMasks[i];
        }
        for (int byte = 0; byte < 256; ++byte) {
            const int members = popcount(mask[byte]);
            const double weight = members != 0 ? 1.0 / members : 0.0;
            for (int comp = 0; comp < kCount; ++comp) {
                double sum = 0.0;
                for (int base = 0; base < 4; ++base) {
                    sum += kSteps[base][comp] * ((mask[byte] >> base) & 1);
                }
                rows[byte][comp] = sum * weight;
            }
            for (int base = 0; base < 4; ++base) {
                // an unknown base is equally likely to be any of the four
                share[byte][base] = members != 0 ? ((mask[byte] >> base) & 1) * weight : 0.25;
            }
            single[byte] = -1;
            for (int base = 0; base < 4; ++base) {
                if (mask[byte] == (1 << base)) {
                    single[byte] = base;
                }
            }
        }
    }
};

const Tables& tables() {
    static const Tables instance;
    return instance;
}

// Number of values one phase produces: three components per context bucket.
std::size_t kmer_buckets(std::size_t k) {
    std::size_t contexts = 1;
    for (std::size_t i = 1; i < k; ++i) {
        contexts *= 4;
    }
    return 3 * contexts;
}

// Add `weight` times the increments (vx, vy, vz) to every bucket reachable by
// expanding the remaining context bases.  Ordinary sequence takes the loop's
// single-base fast path; this recursion only runs for degenerate contexts.
void add_kmer(double* bucket, const unsigned char* context, std::size_t remaining,
              std::size_t index, double weight, double vx, double vy, double vz) {
    if (remaining == 0) {
        bucket[index * 3 + 0] += weight * vx;
        bucket[index * 3 + 1] += weight * vy;
        bucket[index * 3 + 2] += weight * vz;
        return;
    }
    const std::array<double, 4>& share = tables().share[context[0]];
    for (int base = 0; base < 4; ++base) {
        if (share[base] != 0.0) {
            add_kmer(bucket, context + 1, remaining - 1, index * 4 + base,
                     weight * share[base], vx, vy, vz);
        }
    }
}

// The finder measures, inside each window, how linearly the smoothed series
// rises with the window index, and compares that correlation with `min_r`.  The
// scale makes a perfect ramp sit slightly above 1: for a window of `W` points
// the measured value is the Pearson correlation times sqrt((W+1)/(W-1)).
//
// The constant is `2 * sqrt(3)` as the original finder spells it (truncated at
// ten decimals); the same literal keeps the threshold comparisons bit-identical.
constexpr double kCorrelationScale = 3.4641016151;

// Running sums of one sliding window, updated in O(1) per step.
struct WindowSums {
    double xy = 0.0;  // sum of (index within the window) * value
    double y = 0.0;   // sum of values
    double y2 = 0.0;  // sum of squared values
};

double correlation(const WindowSums& sums, double window) {
    const double lxy = sums.xy / (window - 1.0) - sums.y / 2.0;
    const double variance = sums.y2 - sums.y * sums.y / window;
    if (!(variance > 0.0)) {
        return 0.0;  // a flat window has no trend to be correlated with
    }
    return kCorrelationScale * lxy / std::sqrt(variance) / std::sqrt(window);
}

}  // namespace

void build_profile(const char* sequence, std::size_t length, int component, bool prime,
                   double* out) {
    const unsigned char* bytes = reinterpret_cast<const unsigned char*>(sequence);

    // One pass over the input, one lookup and one add per base: characters
    // outside the alphabet already have a zero increment in the table.
    const double* step = tables().rows[0].data() + component;
    double running = 0.0;
    for (std::size_t i = 0; i < length; ++i) {
        running += step[bytes[i] * kCount];
        out[i] = running;
    }
    if (!prime || length < 2) {
        return;
    }

    // The slope is the one through the first and the last value, and every point
    // loses `k * i` (i = 0 .. L-1): the straight line through the first point is
    // what is removed, so the first value stays where it was and the last lands
    // on it.  A second sweep, but a cheap one: one multiply and one subtract per
    // base, with no ramp array.
    const double slope =
        (out[length - 1] - out[0]) / static_cast<double>(length - 1);
    for (std::size_t i = 0; i < length; ++i) {
        out[i] -= slope * static_cast<double>(i);
    }
}

std::vector<Island> find_islands(const double* values, std::size_t length,
                                 std::size_t window, double sigma, double min_r,
                                 double* filtered) {
    // 1. Detrend through the two endpoints: the line through (0, s_0) and
    //    (L-1, s_{L-1}) is removed, so what is left measures the deviation from
    //    the series' own overall direction.  This also closes the loop: the
    //    first and the last detrended value become equal, so the ring has no
    //    step at the origin.
    std::vector<double> origin(values, values + length);
    {
        const double slope =
            (origin[length - 1] - origin[0]) / static_cast<double>(length - 1);
        for (std::size_t i = 1; i < length; ++i) {
            origin[i] -= slope * static_cast<double>(i);
        }
    }

    // 2. Gaussian kernel, 6*ceil(sigma)+1 taps, normalized.
    const std::size_t half = 3 * static_cast<std::size_t>(std::ceil(sigma));
    const std::size_t taps = 2 * half + 1;
    std::vector<double> weights(taps);
    {
        double total = 0.0;
        for (std::size_t j = 0; j < taps; ++j) {
            const double x = static_cast<double>(j) - static_cast<double>(half);
            weights[j] = std::exp(-0.5 * x * x / (sigma * sigma));
            total += weights[j];
        }
        for (double& weight : weights) {
            weight /= total;
        }
    }

    // 3. Circular smoothing: the series is a ring, so neither end is special.
    std::vector<std::size_t> offsets(taps);
    for (std::size_t j = 0; j < taps; ++j) {
        std::ptrdiff_t offset = (static_cast<std::ptrdiff_t>(j) -
                                 static_cast<std::ptrdiff_t>(half)) %
                                static_cast<std::ptrdiff_t>(length);
        if (offset < 0) {
            offset += static_cast<std::ptrdiff_t>(length);
        }
        offsets[j] = static_cast<std::size_t>(offset);
    }
    for (std::size_t i = 0; i < length; ++i) {
        filtered[i] = 0.0;
    }
    for (std::size_t j = 0; j < taps; ++j) {
        const double weight = weights[j];
        std::size_t index = offsets[j];
        for (std::size_t i = 0; i < length; ++i) {
            filtered[i] += origin[index] * weight;
            if (++index == length) {
                index = 0;
            }
        }
    }

    // 4. Slide the window around the ring.  Every start is evaluated and the
    //    window itself wraps, so an island that crosses the origin is seen as a
    //    whole.  The walk begins at a window that is *below* the threshold, so
    //    no island is cut in half by the choice of origin; when every window
    //    qualifies the whole ring is one island.
    const double count = static_cast<double>(window);

    const auto sums_at = [&](std::size_t begin, WindowSums& sums) {
        sums = WindowSums{};
        for (std::size_t i = 0; i < window; ++i) {
            const double value = filtered[(begin + i) % length];
            sums.xy += static_cast<double>(i) * value;
            sums.y += value;
            sums.y2 += value * value;
        }
    };
    // Move the window from [begin, begin + window) to [begin + 1, begin + 1 + window).
    const auto slide = [&](WindowSums& sums, std::size_t begin) {
        const double leaving = filtered[begin % length];
        const double arriving = filtered[(begin + window) % length];
        sums.y += arriving - leaving;
        sums.xy += count * arriving - sums.y;
        sums.y2 += arriving * arriving - leaving * leaving;
    };

    WindowSums sums;
    std::size_t cut = length;  // length means "no quiet window"
    sums_at(0, sums);
    if (correlation(sums, count) <= min_r) {
        cut = 0;
    } else {
        for (std::size_t begin = 1; begin < length; ++begin) {
            slide(sums, begin - 1);
            if (correlation(sums, count) <= min_r) {
                cut = begin;
                break;
            }
        }
    }

    // Regions are built in unwrapped coordinates: `start` is a window start on
    // the ring plus however many turns the walk has made.
    std::vector<Island> regions;
    if (cut == length) {
        regions.push_back({0, length, 0.0});
    } else {
        sums_at(cut, sums);
        bool recording = false;
        std::size_t start = 0;
        for (std::size_t step = 1; step < length; ++step) {
            const std::size_t begin = cut + step;
            slide(sums, begin - 1);
            const double pcc = correlation(sums, count);
            if (recording) {
                if (pcc <= min_r) {
                    regions.push_back({start, begin + window, 0.0});
                    recording = false;
                }
            } else if (pcc > min_r) {
                start = begin;
                recording = regions.empty() || start > regions.back().end;
                if (!recording) {
                    regions.back().end = begin + window;  // merge into the previous island
                }
            }
        }
        if (recording) {
            regions.push_back({start, cut + length - 1 + window, 0.0});
        }
    }

    // 5. Narrow each region to its lowest and highest smoothed point.  Only
    //    rising stretches are islands, so a region whose lowest point comes last
    //    is dropped, as is anything shorter than 10 positions.  An island that
    //    runs past the end is reported with `end > length`: it continues from
    //    position 0.
    std::vector<Island> islands;
    for (const Island& region : regions) {
        std::size_t low = region.start;
        std::size_t high = region.end - 1;
        double low_value = filtered[low % length];
        double high_value = filtered[high % length];
        for (std::size_t i = region.start; i < region.end; ++i) {
            const double value = filtered[i % length];
            if (value < low_value) {
                low = i;
                low_value = value;
            }
            if (value > high_value) {
                high = i;
                high_value = value;
            }
        }
        if (high > low && high - low >= 10) {
            const std::size_t start = low % length;
            const std::size_t span = high + 1 - low;
            islands.push_back({start, start + span,
                               (high_value - low_value) / static_cast<double>(high - low)});
        }
    }

    // The walk starts at a quiet point, so the regions come out rotated; the
    // callers expect them in ascending order.
    std::sort(islands.begin(), islands.end(),
              [](const Island& a, const Island& b) { return a.start < b.start; });
    return islands;
}

void kmer_params(const char* sequence, std::size_t length, std::size_t k,
                 std::size_t phases, double divisor, double* out) {
    const Tables& t = tables();
    const unsigned char* bytes = reinterpret_cast<const unsigned char*>(sequence);
    const std::size_t bucket = kmer_buckets(k);   // values per phase
    const std::size_t total = phases * bucket;
    for (std::size_t i = 0; i < total; ++i) {
        out[i] = 0.0;
    }
    if (length < k) {
        return;
    }

    const std::size_t context_size = k - 1;
    for (std::size_t start = 0; start + k <= length; ++start) {
        // the k-mer's last base is the one whose increments are accumulated
        const double* step = t.rows[bytes[start + context_size]].data();
        double* phase = out + (phases == 3 ? (start % 3) * bucket : 0);

        // Fast path: every context base is definite, so the k-mer picks exactly
        // one bucket and the index is just a base-4 number.
        std::size_t index = 0;
        std::size_t j = 0;
        for (; j < context_size; ++j) {
            const int base = t.single[bytes[start + j]];
            if (base < 0) {
                break;
            }
            index = index * 4 + static_cast<std::size_t>(base);
        }
        if (j == context_size) {
            phase[index * 3 + 0] += step[0];
            phase[index * 3 + 1] += step[1];
            phase[index * 3 + 2] += step[2];
            continue;
        }

        // Degenerate context: spread the k-mer over every bucket it could be.
        add_kmer(phase, bytes + start, context_size, 0, 1.0, step[0], step[1], step[2]);
    }

    if (divisor != 1.0) {
        for (std::size_t i = 0; i < total; ++i) {
            out[i] /= divisor;
        }
    }
}

}  // namespace zcurve
