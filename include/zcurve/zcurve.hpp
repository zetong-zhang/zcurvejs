// zcurvepy -- cumulative Z-curve component profiles and Z-island detection.
//
// One base moves the cumulative point by a fixed amount in each of five
// coordinates, so a series is just the running sum of those increments.  That is
// `build_profile()`.  A Z-island is a stretch where that series rises steadily
// and almost linearly; `find_islands()` looks for those.
#ifndef ZCURVE_ZCURVE_HPP
#define ZCURVE_ZCURVE_HPP

#include <cstddef>
#include <vector>

namespace zcurve {

// Component series, in the order the Python API accepts them as `comp`.
enum Component {
    kX = 0,   // x_n  = (A_n + G_n) - (C_n + T_n)   purine     vs pyrimidine
    kY = 1,   // y_n  = (A_n + C_n) - (G_n + T_n)   amino      vs keto
    kZ = 2,   // z_n  = (A_n + T_n) - (G_n + C_n)   strong(H)  vs weak
    kAT = 3,  // AT_n = A_n - T_n                   disparity
    kGC = 4,  // GC_n = G_n - C_n                   disparity
    kCount = 5,
};

// Fill `out` with the `length` values of `component`.
//
// With `prime`, the trend is removed as well: the slope is the one through the
// first and the last value, `k = (s_L - s_1) / (L - 1)`, and every point becomes
// `out[n] = s_n - k * n` with `n = 1 .. L`.  A character outside the alphabet
// contributes nothing, exactly like `N`.  `component` must be in `[0, kCount)`.
void build_profile(const char* sequence, std::size_t length, int component, bool prime,
                   double* out);

// One island: the rising stretch of the smoothed series from `start` up to
// `end` (exclusive), and its average slope across that stretch.
struct Island {
    std::size_t start;
    std::size_t end;
    double slope;
};

// Find the islands of one component series, e.g. the result of `build_profile`.
//
// The series is first detrended through its two endpoints, then smoothed with a
// circular Gaussian of standard deviation `sigma`, and finally scanned with a
// sliding window: a window is inside an island while the correlation between the
// smoothed values and the window index stays above `min_r`.  Each island is then
// narrowed to the stretch between its lowest and highest smoothed point, and
// islands shorter than 10 positions are dropped.
//
// The series is always treated as a ring, whatever its topology: the window
// walks all the way round, so an island that crosses position 0 is found whole.
// Its `end` is then larger than `length`, which means it continues from the
// start; the detrending closes the loop, so there is no step at the origin.
//
// `filtered` receives the detrended, smoothed series, one value per input.
// `window` must be in `[10, length]`, `sigma` in `[0.5, 10]`, `min_r` in `[0, 1]`.
std::vector<Island> find_islands(const double* values, std::size_t length,
                                 std::size_t window, double sigma, double min_r,
                                 double* filtered);

// Z-curve parameters of a sequence, up to a k-mer context.
//
// Every k-mer contributes the x, y and z increments of its *last* base to one
// bucket, chosen by its first `k - 1` bases as a base-4 number (A=0, C=1, G=2,
// T=3) and, when `phases` is 3, by the phase of its first base.  The result has
// `phases * 3 * 4^(k-1)` values:
//
//     phases == 1:  context * 3 + component
//     phases == 3:  phase * 3 * 4^(k-1) + context * 3 + component
//
// every sum divided by `divisor`.  With `k == 1` this is the classical set:
// `[x, y, z] / L` and `[x, y, z] / (L / 3)` per phase.
//
// A degenerate context base spreads the k-mer over the buckets it could be, by
// the uniform distribution over the bases it stands for; an unknown base is
// equally likely to be any of the four.
void kmer_params(const char* sequence, std::size_t length, std::size_t k,
                 std::size_t phases, double divisor, double* out);

}  // namespace zcurve

#endif  // ZCURVE_ZCURVE_HPP
