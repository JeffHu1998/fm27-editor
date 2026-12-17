// Build from the repository root with clang-21 --target=wasm32 -O3 -msimd128
// -nostdlib -Wl,--no-entry -Wl,--strip-all -Wl,--export-memory -o core/scan.wasm scripts/scan.c
// Read-only candidate filters for reader.js. Return the first possible offset
// or the exclusive bound. JS validates every candidate, including the tail.
#include <wasm_simd128.h>
#include <stdint.h>

#define SCAN(name) __attribute__((export_name(#name))) int name
static const uint8_t *const b = (const uint8_t *)131072;
static inline uint32_t word(int i) {
    uint32_t x;
    __builtin_memcpy(&x, b+i, 4);
    return x;
}
static inline v128_t load(int i) { return wasm_v128_load(b+i); }
static inline unsigned zeros(v128_t v) {
    return wasm_i8x16_bitmask(wasm_i8x16_eq(v, wasm_i8x16_splat(0)));
}

SCAN(pool)(int i, int end) {
    for (; i < end; ++i) {
        uint32_t len = word(i+4);
        if (len-1 >= 251 || b[i+3]) continue;
        int j = i+8+len;
        if (j < end && word(j+4)-1 < 251 && word(j) > word(i)) return i;
    }
    return end;
}
static inline int trailer(int i) {
    return word(i) < 1000000 && word(i+4) && word(i+4) != UINT32_MAX && word(i+4) == word(i+8);
}
static inline int next_record(int i, int end, int team) {
    // Check 16 possible starts at once, then verify the full repeated UID.
    // The scalar tail keeps vector loads within the input boundary.
    for (; i + 16 <= end; i += 16) {
        v128_t tag = load(i+12);
        unsigned mask = team ? zeros((tag ^ wasm_i8x16_splat(10)) & wasm_i8x16_splat(-2))
                             : zeros(tag) | zeros(tag ^ wasm_i8x16_splat(12));
        if (!mask) continue;
        mask &= zeros(load(i+3) | (load(i+4) ^ load(i+8)) | (load(i+7) ^ load(i+11)));
        while (mask) {
            int j = i + __builtin_ctz(mask);
            if (trailer(j)) return j;
            mask &= mask-1;
        }
    }
    for (; i < end; ++i) {
        int tag = b[i+12];
        if ((team ? tag == 10 || tag == 11 : !tag || tag == 12) && trailer(i)) break;
    }
    return i;
}
SCAN(club)(int i, int end) { return next_record(i, end, 0); }
SCAN(team)(int i, int end) { return next_record(i, end, 1); }
SCAN(header)(int i, int end, int tag) {
    for (; i < end; ++i)
        if (b[i-10] == 1 && b[i] == tag && !b[i-1] && !word(i-14)
            && word(i-9) == word(i-18)) break;
    return i;
}
SCAN(player)(int i, int end) {
    for (; i < end; ++i)
        if (b[i-39] && b[i-39] <= 200 && b[i-37] && b[i-37] <= 200 &&
            !(word(i-61) & 0xffffff) && word(i-54) &&
            (word(i-54) == word(i-50) || b[i-46] == 2)) break;
    return i;
}
SCAN(person)(int i, int end, uint32_t id) {
    // Compare the low byte in parallel, then verify the entire EID.
    v128_t lo = wasm_i8x16_splat((int8_t)id);
    for (; i+16 <= end; i+=16) {
        unsigned mask = wasm_i8x16_bitmask(wasm_i8x16_eq(load(i), lo));
        while (mask) {
            int j = i + __builtin_ctz(mask);
            if (word(j) == id) return j;
            mask &= mask-1;
        }
    }
    return i;
}
SCAN(identity)(int i, int end, int year) {
    // Three name flags and three high bytes of the name length must be zero.
    for (; i+16 <= end; i+=16) {
        v128_t flags = load(i+4) | load(i+9) | load(i+14);
        unsigned mask = zeros(flags | load(i+16) | load(i+17) | load(i+18));
        while (mask) {
            int j = i + __builtin_ctz(mask);
            int d = j + 19 + b[j+15];
            if (b[j+15] <= 200 && d+30 <= end+40) {
                int y = word(d) >> 16;
                if (y >= year-80 && y <= year-12) return j;
            }
            mask &= mask-1;
        }
    }
    return i;
}
