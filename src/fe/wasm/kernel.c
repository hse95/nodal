/*
 * Nodal solver kernel: the numeric part of the supernodal LDLᵀ factorization and the triangular solves,
 * compiled to WebAssembly with 128-bit SIMD. The symbolic analysis and the memory layout are made in
 * TypeScript (src/fe/supernodal.ts); this file follows the same steps as numericTS and solveTS there, with
 * the column work of each panel done in blocks so that most of it becomes dense matrix products.
 *
 * Panels are row-major: supernode s owns X[valPtr[s] ...], nr rows (its own c columns, then the rows below),
 * c values per row. No pivoting; a pivot is "zero" when |d| <= tol * |original diagonal|, exactly as in the
 * reference factorization in sparse.ts, and is then replaced by that diagonal (or 1) so that every
 * mechanism is found in one pass.
 *
 * Freestanding C: no libc, no allocation. Every array lives in linear memory at offsets chosen by the caller.
 * Build: npm run wasm (clang --target=wasm32 -O3 -msimd128). MIT license, part of Nodal.
 */
#include <wasm_simd128.h>

#define EXPORT __attribute__((visibility("default")))
#ifndef NB
#define NB 48          /* column block width inside a panel */
#endif

/* The compiler may turn loops into calls to these. */
void *memset(void *d, int c, unsigned long n) { unsigned char *p = d; while (n--) *p++ = (unsigned char)c; return d; }
void *memcpy(void *d, const void *s, unsigned long n) { unsigned char *p = d; const unsigned char *q = s; while (n--) *p++ = *q++; return d; }

static inline double hsum(v128_t v) { return wasm_f64x2_extract_lane(v, 0) + wasm_f64x2_extract_lane(v, 1); }
static inline int imin(int a, int b) { return a < b ? a : b; }

/* Four dot products of length K at once: a0..a3 against one row b. */
static inline void dot4x1(const double *a0, const double *a1, const double *a2, const double *a3, const double *b, int K, double *o) {
  v128_t s0 = wasm_f64x2_splat(0), s1 = s0, s2 = s0, s3 = s0;
  int t = 0;
  for (; t + 1 < K; t += 2) {
    v128_t bv = wasm_v128_load(b + t);
    s0 = wasm_f64x2_add(s0, wasm_f64x2_mul(wasm_v128_load(a0 + t), bv));
    s1 = wasm_f64x2_add(s1, wasm_f64x2_mul(wasm_v128_load(a1 + t), bv));
    s2 = wasm_f64x2_add(s2, wasm_f64x2_mul(wasm_v128_load(a2 + t), bv));
    s3 = wasm_f64x2_add(s3, wasm_f64x2_mul(wasm_v128_load(a3 + t), bv));
  }
  o[0] = hsum(s0); o[1] = hsum(s1); o[2] = hsum(s2); o[3] = hsum(s3);
  if (t < K) { double bt = b[t]; o[0] += a0[t] * bt; o[1] += a1[t] * bt; o[2] += a2[t] * bt; o[3] += a3[t] * bt; }
}
/* Eight dot products: rows a0..a3 against rows b0 and b1 (o[0..3] with b0, o[4..7] with b1). */
static inline void dot4x2(const double *a0, const double *a1, const double *a2, const double *a3, const double *b0, const double *b1, int K, double *o) {
  v128_t s0 = wasm_f64x2_splat(0), s1 = s0, s2 = s0, s3 = s0, s4 = s0, s5 = s0, s6 = s0, s7 = s0;
  int t = 0;
  for (; t + 1 < K; t += 2) {
    v128_t x0 = wasm_v128_load(a0 + t), x1 = wasm_v128_load(a1 + t), x2 = wasm_v128_load(a2 + t), x3 = wasm_v128_load(a3 + t);
    v128_t y0 = wasm_v128_load(b0 + t), y1 = wasm_v128_load(b1 + t);
    s0 = wasm_f64x2_add(s0, wasm_f64x2_mul(x0, y0)); s4 = wasm_f64x2_add(s4, wasm_f64x2_mul(x0, y1));
    s1 = wasm_f64x2_add(s1, wasm_f64x2_mul(x1, y0)); s5 = wasm_f64x2_add(s5, wasm_f64x2_mul(x1, y1));
    s2 = wasm_f64x2_add(s2, wasm_f64x2_mul(x2, y0)); s6 = wasm_f64x2_add(s6, wasm_f64x2_mul(x2, y1));
    s3 = wasm_f64x2_add(s3, wasm_f64x2_mul(x3, y0)); s7 = wasm_f64x2_add(s7, wasm_f64x2_mul(x3, y1));
  }
  o[0] = hsum(s0); o[1] = hsum(s1); o[2] = hsum(s2); o[3] = hsum(s3); o[4] = hsum(s4); o[5] = hsum(s5); o[6] = hsum(s6); o[7] = hsum(s7);
  if (t < K) {
    double u = b0[t], w = b1[t];
    o[0] += a0[t] * u; o[1] += a1[t] * u; o[2] += a2[t] * u; o[3] += a3[t] * u;
    o[4] += a0[t] * w; o[5] += a1[t] * w; o[6] += a2[t] * w; o[7] += a3[t] * w;
  }
}
static inline double dot1(const double *a, const double *b, int K) {
  v128_t s = wasm_f64x2_splat(0);
  int t = 0;
  for (; t + 1 < K; t += 2) s = wasm_f64x2_add(s, wasm_f64x2_mul(wasm_v128_load(a + t), wasm_v128_load(b + t)));
  double r = hsum(s);
  if (t < K) r += a[t] * b[t];
  return r;
}

/* C[i][j] -= A[i] . B[j] for i < M, j < N (rows of length K; leading dimensions lda, ldb, ldc). */
static void gemm_nt_sub(int M, int N, int K, const double *A, int lda, const double *B, int ldb, double *C, int ldc) {
  double o[8];
  int i = 0;
  for (; i + 3 < M; i += 4) {
    const double *a0 = A + (long)i * lda, *a1 = a0 + lda, *a2 = a1 + lda, *a3 = a2 + lda;
    double *c0 = C + (long)i * ldc, *c1 = c0 + ldc, *c2 = c1 + ldc, *c3 = c2 + ldc;
    int j = 0;
    for (; j + 1 < N; j += 2) {
      dot4x2(a0, a1, a2, a3, B + (long)j * ldb, B + (long)(j + 1) * ldb, K, o);
      c0[j] -= o[0]; c1[j] -= o[1]; c2[j] -= o[2]; c3[j] -= o[3];
      c0[j + 1] -= o[4]; c1[j + 1] -= o[5]; c2[j + 1] -= o[6]; c3[j + 1] -= o[7];
    }
    if (j < N) { dot4x1(a0, a1, a2, a3, B + (long)j * ldb, K, o); c0[j] -= o[0]; c1[j] -= o[1]; c2[j] -= o[2]; c3[j] -= o[3]; }
  }
  for (; i < M; i++) for (int j = 0; j < N; j++) C[(long)i * ldc + j] -= dot1(A + (long)i * lda, B + (long)j * ldb, K);
}

/* Assemble the lower triangle of A (by columns, with the source index of each value) into zeroed panels. */
EXPORT void assemble(int ns, const int *first, const int *rowPtr, const int *rows, const int *valPtr,
                     const int *lowPtr, const int *lowRow, const int *lowSrc, const double *Ax, double *X, double *diag0, int *rel) {
  for (int s = 0; s < ns; s++) {
    int f = first[s], c = first[s + 1] - f;
    double *P = X + (unsigned)valPtr[s];
    for (int p = rowPtr[s]; p < rowPtr[s + 1]; p++) rel[rows[p]] = p - rowPtr[s];
    for (int j = f; j < f + c; j++) for (int p = lowPtr[j]; p < lowPtr[j + 1]; p++) {
      int i = lowRow[p]; double v = Ax[lowSrc[p]];
      P[(long)rel[i] * c + (j - f)] += v;
      if (i == j) diag0[j] = v;
    }
  }
}

static inline double pivot(int j, double dk, const double *diag0, double tol, int *zp, int *counts) {
  double scale = diag0[j] < 0 ? -diag0[j] : diag0[j], ad = dk < 0 ? -dk : dk;
  if (ad <= tol * scale || scale == 0 || dk != dk || ad == __builtin_inf()) { zp[counts[0]++] = j; return scale > 0 ? scale : 1; }
  if (dk < 0) counts[1]++;
  return dk;
}

/*
 * Factor supernodes s0 .. s1-1 (in order; earlier ones must be done). W holds maxBelow x maxCols, WD maxCols x maxCols
 * doubles; rel maxBelow ints. counts[0] = zero pivots so far (their columns in zp), counts[1] = negative pivots.
 */
EXPORT void factor_range(int s0, int s1, const int *first, const int *rowPtr, const int *rows, const int *valPtr, const int *sup,
                         double *X, double *D, const double *diag0, double *W, double *WD, int *rel, int *zp, int *counts, double tol) {
  for (int s = s0; s < s1; s++) {
    int f = first[s], c = first[s + 1] - f, r0 = rowPtr[s], nr = rowPtr[s + 1] - r0, m = nr - c;
    double *P = X + (unsigned)valPtr[s];
    for (int k0 = 0; k0 < c; k0 += NB) {
      int k1 = imin(c, k0 + NB);
      /* Columns k0..k1 of every row from k0 down: subtract what the earlier column blocks contribute. */
      if (k0 > 0) gemm_nt_sub(nr - k0, k1 - k0, k0, P + (long)k0 * c, c, WD + (long)k0 * c, c, P + (long)k0 * c + k0, c);
      /* The diagonal sub-block, row by row. */
      for (int k = k0; k < k1; k++) {
        double *r = P + (long)k * c, *wk = WD + (long)k * c;
        for (int t = k0; t < k; t++) r[t] = (r[t] - dot1(r + k0, WD + (long)t * c + k0, t - k0)) / D[f + t];
        double dk = r[k];
        for (int t = k0; t < k; t++) { wk[t] = r[t] * D[f + t]; dk -= r[t] * wk[t]; }
        D[f + k] = pivot(f + k, dk, diag0, tol, zp, counts);
        r[k] = 1;
      }
      /* The rows below the sub-block (rest of the diagonal block, then the rows below the supernode). */
      for (int i = k1; i < nr; i++) {
        double *r = P + (long)i * c;
        for (int k = k0; k < k1; k++) r[k] = (r[k] - dot1(r + k0, WD + (long)k * c + k0, k - k0)) / D[f + k];
      }
      /* D-scaled copies of the finished columns, for the later column blocks of this panel. */
      for (int k = k1; k < c; k++) { double *r = P + (long)k * c, *wk = WD + (long)k * c; for (int t = k0; t < k1; t++) wk[t] = r[t] * D[f + t]; }
    }
    if (m == 0) continue;
    /* The update L_b D L_bᵀ goes to the supernodes that own the rows below. */
    const double *Lb = P + (long)c * c;
    for (int i = 0; i < m; i++) { const double *r = Lb + (long)i * c; double *w = W + (long)i * c; for (int t = 0; t < c; t++) w[t] = r[t] * D[f + t]; }
    const int *R = rows + r0 + c;
    int i0 = 0;
    while (i0 < m) {
      int T = sup[R[i0]], fT = first[T], lT = first[T + 1] - 1, cT = lT - fT + 1, i1 = i0;
      while (i1 < m && R[i1] <= lT) i1++;
      double *PT = X + (unsigned)valPtr[T];
      int q = rowPtr[T];
      for (int i = i0; i < m; i++) { int g = R[i]; while (rows[q] != g) q++; rel[i] = q - rowPtr[T]; }
      double o[8];
      /* Columns i0..i1 of T, rows from the same column down; four rows and two columns at a time. */
      for (int j = i0; j < i1; j += 2) {
        int two = j + 1 < i1, cj = R[j] - fT, cj1 = two ? R[j + 1] - fT : cj;    /* the two columns need not be adjacent */
        const double *b0 = W + (long)j * c, *b1 = two ? b0 + c : b0;
        int i = j;
        /* The first rows may lie above column j+1 (upper triangle): do them one by one. */
        for (; i < j + 2 && i < m; i++) {
          const double *a = Lb + (long)i * c;
          PT[(long)rel[i] * cT + cj] -= dot1(a, b0, c);
          if (two && i >= j + 1) PT[(long)rel[i] * cT + cj1] -= dot1(a, b1, c);
        }
        for (; i + 3 < m; i += 4) {
          const double *a0 = Lb + (long)i * c;
          dot4x2(a0, a0 + c, a0 + 2 * c, a0 + 3 * c, b0, b1, c, o);
          double *d0 = PT + (long)rel[i] * cT, *d1 = PT + (long)rel[i + 1] * cT, *d2 = PT + (long)rel[i + 2] * cT, *d3 = PT + (long)rel[i + 3] * cT;
          d0[cj] -= o[0]; d1[cj] -= o[1]; d2[cj] -= o[2]; d3[cj] -= o[3];
          if (two) { d0[cj1] -= o[4]; d1[cj1] -= o[5]; d2[cj1] -= o[6]; d3[cj1] -= o[7]; }
        }
        for (; i < m; i++) {
          const double *a = Lb + (long)i * c;
          PT[(long)rel[i] * cT + cj] -= dot1(a, b0, c);
          if (two) PT[(long)rel[i] * cT + cj1] -= dot1(a, b1, c);
        }
      }
      i0 = i1;
    }
  }
}

/* Solve L D Lᵀ x = b in place (x holds b on entry). t: maxCols doubles of scratch. */
EXPORT void solve(int ns, const int *first, const int *rowPtr, const int *rows, const int *valPtr, const double *X, const double *D, double *x, double *t, int n) {
  for (int s = 0; s < ns; s++) {
    int f = first[s], c = first[s + 1] - f, r0 = rowPtr[s], m = rowPtr[s + 1] - r0 - c;
    const double *P = X + (unsigned)valPtr[s];
    for (int k = 1; k < c; k++) x[f + k] -= dot1(P + (long)k * c, x + f, k);
    for (int i = 0; i < m; i++) x[rows[r0 + c + i]] -= dot1(P + (long)(c + i) * c, x + f, c);
  }
  for (int j = 0; j < n; j++) x[j] /= D[j];
  for (int s = ns - 1; s >= 0; s--) {
    int f = first[s], c = first[s + 1] - f, r0 = rowPtr[s], m = rowPtr[s + 1] - r0 - c;
    const double *P = X + (unsigned)valPtr[s];
    for (int k = 0; k < c; k++) t[k] = 0;
    for (int i = 0; i < m; i++) {
      double xi = x[rows[r0 + c + i]];
      if (xi != 0) { const double *r = P + (long)(c + i) * c; for (int u = 0; u < c; u++) t[u] += r[u] * xi; }
    }
    for (int k = c - 1; k >= 0; k--) {
      double v = x[f + k] - t[k];
      x[f + k] = v;
      if (v != 0) { const double *r = P + (long)k * c; for (int u = 0; u < k; u++) t[u] += r[u] * v; }
    }
  }
}
