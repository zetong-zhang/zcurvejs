// The Node-API binding: the only file that includes node_api.h.
//
// Everything numerical lives in zcurve.cpp.  This layer only turns JavaScript
// values into plain pointers, calls the core, and wraps the result back into a
// typed array or a small object -- no copies and no per-element JavaScript.
#include <node_api.h>

#include <cmath>
#include <cstddef>
#include <cstdio>
#include <new>
#include <vector>

#include "zcurve/version.hpp"
#include "zcurve/zcurve.hpp"

namespace {

// --- throwing --------------------------------------------------------------

napi_value type_error(napi_env env, const char* message) {
    napi_throw_type_error(env, nullptr, message);
    return nullptr;
}

napi_value range_error(napi_env env, const char* message) {
    napi_throw_range_error(env, nullptr, message);
    return nullptr;
}

// --- reading arguments -----------------------------------------------------

struct Bytes {
    const char* data = nullptr;
    std::size_t size = 0;
};

// A Buffer, a Uint8Array (or another 8-bit array), or an ArrayBuffer.
bool read_bytes(napi_env env, napi_value value, Bytes* out) {
    bool is_buffer = false;
    if (napi_is_buffer(env, value, &is_buffer) == napi_ok && is_buffer) {
        void* data = nullptr;
        std::size_t length = 0;
        if (napi_get_buffer_info(env, value, &data, &length) != napi_ok) {
            return false;
        }
        out->data = static_cast<const char*>(data);
        out->size = length;
        return true;
    }

    bool is_array = false;
    if (napi_is_arraybuffer(env, value, &is_array) == napi_ok && is_array) {
        void* data = nullptr;
        std::size_t length = 0;
        if (napi_get_arraybuffer_info(env, value, &data, &length) != napi_ok) {
            return false;
        }
        out->data = static_cast<const char*>(data);
        out->size = length;
        return true;
    }

    bool is_typed = false;
    if (napi_is_typedarray(env, value, &is_typed) != napi_ok || !is_typed) {
        return false;
    }
    napi_typedarray_type type;
    std::size_t length = 0;
    void* data = nullptr;
    napi_value buffer = nullptr;
    std::size_t offset = 0;
    if (napi_get_typedarray_info(env, value, &type, &length, &data, &buffer, &offset) != napi_ok) {
        return false;
    }
    std::size_t width = 0;
    switch (type) {
        case napi_int8_array:
        case napi_uint8_array:
        case napi_uint8_clamped_array:
            width = 1;
            break;
        default:
            return false;  // not a byte view
    }
    out->data = static_cast<const char*>(data);
    out->size = length * width;
    return true;
}

struct Doubles {
    const double* data = nullptr;
    std::size_t size = 0;
};

bool read_doubles(napi_env env, napi_value value, Doubles* out) {
    bool is_typed = false;
    if (napi_is_typedarray(env, value, &is_typed) != napi_ok || !is_typed) {
        return false;
    }
    napi_typedarray_type type;
    std::size_t length = 0;
    void* data = nullptr;
    napi_value buffer = nullptr;
    std::size_t offset = 0;
    if (napi_get_typedarray_info(env, value, &type, &length, &data, &buffer, &offset) != napi_ok) {
        return false;
    }
    if (type != napi_float64_array) {
        return false;
    }
    out->data = static_cast<const double*>(data);
    out->size = length;
    return true;
}

// --- creating results ------------------------------------------------------

// A fresh Float64Array of `length` values; `*data` points at its storage.
napi_value make_doubles(napi_env env, std::size_t length, double** data) {
    void* raw = nullptr;
    napi_value buffer = nullptr;
    if (napi_create_arraybuffer(env, length * sizeof(double), &raw, &buffer) != napi_ok) {
        return nullptr;
    }
    napi_value result = nullptr;
    if (napi_create_typedarray(env, napi_float64_array, length, buffer, 0, &result) != napi_ok) {
        return nullptr;
    }
    *data = static_cast<double*>(raw);
    return result;
}

bool set_number(napi_env env, napi_value object, const char* name, double value) {
    napi_value number = nullptr;
    if (napi_create_double(env, value, &number) != napi_ok) {
        return false;
    }
    return napi_set_named_property(env, object, name, number) == napi_ok;
}

// --- the exported functions ------------------------------------------------

napi_value Zcurve(napi_env env, napi_callback_info info) {
    std::size_t argc = 3;
    napi_value args[3];
    if (napi_get_cb_info(env, info, &argc, args, nullptr, nullptr) != napi_ok) {
        return nullptr;
    }
    if (argc < 2) {
        return type_error(env, "zcurve(sequence, component, prime = false) needs a sequence and a component");
    }

    Bytes bytes;
    if (!read_bytes(env, args[0], &bytes)) {
        return type_error(env, "the sequence must be a Buffer, a Uint8Array or an ArrayBuffer");
    }

    int32_t component = 0;
    if (napi_get_value_int32(env, args[1], &component) != napi_ok) {
        return type_error(env, "component must be an integer");
    }
    if (component < 0 || component >= static_cast<int32_t>(zcurve::kCount)) {
        char message[96];
        std::snprintf(message, sizeof message, "component must be in [0, %d), got %d",
                      static_cast<int>(zcurve::kCount), static_cast<int>(component));
        return range_error(env, message);
    }

    bool prime = false;
    if (argc > 2 && napi_get_value_bool(env, args[2], &prime) != napi_ok) {
        return type_error(env, "prime must be a boolean");
    }

    double* data = nullptr;
    napi_value result = make_doubles(env, bytes.size, &data);
    if (result == nullptr) {
        return nullptr;
    }
    zcurve::build_profile(bytes.data, bytes.size, component, prime, data);
    return result;
}

napi_value FindIsland(napi_env env, napi_callback_info info) {
    std::size_t argc = 4;
    napi_value args[4];
    if (napi_get_cb_info(env, info, &argc, args, nullptr, nullptr) != napi_ok) {
        return nullptr;
    }
    if (argc < 4) {
        return type_error(env, "findIsland(values, window, sigma, minR) needs four arguments");
    }

    Doubles values;
    if (!read_doubles(env, args[0], &values)) {
        return type_error(env, "values must be a Float64Array");
    }

    int64_t window = 0;
    double sigma = 0.0;
    double min_r = 0.0;
    if (napi_get_value_int64(env, args[1], &window) != napi_ok) {
        return type_error(env, "window must be an integer");
    }
    if (napi_get_value_double(env, args[2], &sigma) != napi_ok) {
        return type_error(env, "sigma must be a number");
    }
    if (napi_get_value_double(env, args[3], &min_r) != napi_ok) {
        return type_error(env, "minR must be a number");
    }
    if (window < 10 || window > 10000000) {
        return range_error(env, "window must be in [10, 10000000]");
    }
    if (static_cast<std::size_t>(window) > values.size) {
        return range_error(env, "values must be at least window long");
    }
    if (!(sigma >= 0.5 && sigma <= 10.0)) {
        return range_error(env, "sigma must be in [0.5, 10]");
    }
    if (!(min_r >= 0.0 && min_r <= 1.0)) {
        return range_error(env, "minR must be in [0, 1]");
    }

    double* filtered_data = nullptr;
    napi_value filtered = make_doubles(env, values.size, &filtered_data);
    if (filtered == nullptr) {
        return nullptr;
    }

    std::vector<zcurve::Island> islands;
    try {
        islands = zcurve::find_islands(values.data, values.size, static_cast<std::size_t>(window),
                                       sigma, min_r, filtered_data);
    } catch (const std::bad_alloc&) {
        napi_throw_error(env, nullptr, "out of memory");
        return nullptr;
    }

    napi_value list = nullptr;
    if (napi_create_array_with_length(env, islands.size(), &list) != napi_ok) {
        return nullptr;
    }
    for (std::size_t i = 0; i < islands.size(); ++i) {
        napi_value item = nullptr;
        if (napi_create_object(env, &item) != napi_ok) {
            return nullptr;
        }
        napi_value start = nullptr;
        napi_value end = nullptr;
        if (napi_create_int64(env, static_cast<int64_t>(islands[i].start), &start) != napi_ok ||
            napi_create_int64(env, static_cast<int64_t>(islands[i].end), &end) != napi_ok ||
            napi_set_named_property(env, item, "start", start) != napi_ok ||
            napi_set_named_property(env, item, "end", end) != napi_ok ||
            !set_number(env, item, "slope", islands[i].slope)) {
            return nullptr;
        }
        if (napi_set_element(env, list, static_cast<uint32_t>(i), item) != napi_ok) {
            return nullptr;
        }
    }

    napi_value result = nullptr;
    if (napi_create_object(env, &result) != napi_ok ||
        napi_set_named_property(env, result, "filtered", filtered) != napi_ok ||
        napi_set_named_property(env, result, "islands", list) != napi_ok) {
        return nullptr;
    }
    return result;
}

napi_value ZParam(napi_env env, napi_callback_info info) {
    std::size_t argc = 3;
    napi_value args[3];
    if (napi_get_cb_info(env, info, &argc, args, nullptr, nullptr) != napi_ok) {
        return nullptr;
    }
    if (argc < 1) {
        return type_error(env, "zParam(sequence, k = 1, phase = false) needs a sequence");
    }

    Bytes bytes;
    if (!read_bytes(env, args[0], &bytes)) {
        return type_error(env, "the sequence must be a Buffer, a Uint8Array or an ArrayBuffer");
    }

    int64_t k = 1;
    if (argc > 1 && napi_get_value_int64(env, args[1], &k) != napi_ok) {
        return type_error(env, "k must be an integer");
    }
    if (k < 1 || k > 8) {
        return range_error(env, "k must be between 1 and 8");
    }

    bool phase = false;
    if (argc > 2 && napi_get_value_bool(env, args[2], &phase) != napi_ok) {
        return type_error(env, "phase must be a boolean");
    }

    const std::size_t length = bytes.size;
    if (length < static_cast<std::size_t>(k)) {
        char message[96];
        std::snprintf(message, sizeof message, "sequence must be at least k = %lld bases",
                      static_cast<long long>(k));
        return range_error(env, message);
    }
    if (phase && length % 3 != 0) {
        char message[160];
        std::snprintf(message, sizeof message,
                      "the sequence length must be a multiple of 3 for the phase parameters, got %zu",
                      length);
        return range_error(env, message);
    }

    std::size_t contexts = 1;
    for (int64_t i = 1; i < k; ++i) {
        contexts *= 4;
    }
    const std::size_t phases = phase ? 3 : 1;
    const double divisor = phase ? static_cast<double>(length) / 3.0
                                 : static_cast<double>(length);

    double* data = nullptr;
    napi_value result = make_doubles(env, phases * 3 * contexts, &data);
    if (result == nullptr) {
        return nullptr;
    }
    zcurve::kmer_params(bytes.data, length, static_cast<std::size_t>(k), phases, divisor, data);
    return result;
}

// --- module ----------------------------------------------------------------

void set_method(napi_env env, napi_value exports, const char* name, napi_callback callback) {
    napi_value function = nullptr;
    if (napi_create_function(env, name, NAPI_AUTO_LENGTH, callback, nullptr, &function) != napi_ok) {
        return;
    }
    napi_set_named_property(env, exports, name, function);
}

}  // namespace

NAPI_MODULE_INIT() {
    napi_value version = nullptr;
    napi_create_string_utf8(env, ZCURVE_VERSION_STRING, NAPI_AUTO_LENGTH, &version);
    napi_set_named_property(env, exports, "version", version);

    napi_value count = nullptr;
    napi_create_int32(env, static_cast<int32_t>(zcurve::kCount), &count);
    napi_set_named_property(env, exports, "componentCount", count);

    set_method(env, exports, "zcurve", Zcurve);
    set_method(env, exports, "findIsland", FindIsland);
    set_method(env, exports, "zParam", ZParam);
    return exports;
}
