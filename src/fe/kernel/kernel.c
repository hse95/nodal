/*
 * Nodal solver kernel: the numeric part of the multifrontal LDLᵀ factorization and the triangular solves,
 * compiled to WebAssembly with 128-bit SIMD. The symbolic analysis and the memory layout are made in
 * TypeScript (src/fe/fronts.ts, src/fe/wasm.ts).
 *
 * Front s eliminates c consecutive columns; m more rows have entries below them. Its lower triangle is kept in
 * block columns of at most NB columns, each stored row-major and without gaps from its own first row down:
 *
 *   pivot part  block b holds columns b NB .. min(c, (b+1) NB), rows b NB .. c+m   (this is the factor L)
 *   update part block b holds columns b NB .. min(m, (b+1) NB), rows b NB .. m, counted from row c
 *
 * Every entry of a front receives its contributions in one fixed order: the matrix entry, the children in their
 * order, then one subtraction per pivot block, in the order of the blocks. Each subtraction is a dot product
 * summed in the same order whatever the grouping of rows and columns (dot1, dot4x1, dot4x2). So the result does
 * not depend, not even in the last bit, on which thread does which block (src/fe/parallel-factor.ts).
 *
 * No pivoting; a pivot is "zero" when |d| <= tol * |original diagonal|, exactly as in the reference
 * factorization in sparse.ts, and is then replaced by that diagonal (or 1) so that every mechanism is found in
 * one pass.
 *
 * Freestanding C: no libc, no allocation. Every array lives in linear memory at offsets chosen by the caller.
 * Build: npm run wasm (clang --target=wasm32 -O3 -msimd128). MIT license, part of Nodal.
 */
#include <wasm_simd128.h>

#define EXPORT __attribute__((visibility("default")))
/* Also called from C, but never copied into the caller: browsers compile each function again for speed once it has been
   called often enough, and one function that does all the work of a factorization in a single call would miss that. */
#define SHARED EXPORT __attribute__((noinline))
#define NB 48          /* block column width; the same number is in src/fe/fronts.ts */
#define IB 12          /* inner block width when a block column is factored */

/* The compiler may turn loops into calls to these. */
void *memset(void *d, int c, unsigned long n) { unsigned char *p = d; while (n--) *p++ = (unsigned char)c; return d; }
void *memcpy(void *d, const void *s, unsigned long n) { unsigned char *p = d; const unsigned char *q = s; while (n--) *p++ = *q++; return d; }

static inline double hsum(v128_t v) { return wasm_f64x2_extract_lane(v, 0) + wasm_f64x2_extract_lane(v, 1); }
/* (sum of the lanes of a, sum of the lanes of b) */
static inline v128_t hsum2(v128_t a, v128_t b) { return wasm_f64x2_add(wasm_i64x2_shuffle(a, b, 0, 2), wasm_i64x2_shuffle(a, b, 1, 3)); }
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
  v128_t r0 = hsum2(s0, s1), r1 = hsum2(s2, s3);
  if (t < K) {
    v128_t bt = wasm_v128_load64_splat(b + t);
    r0 = wasm_f64x2_add(r0, wasm_f64x2_mul(wasm_f64x2_make(a0[t], a1[t]), bt));
    r1 = wasm_f64x2_add(r1, wasm_f64x2_mul(wasm_f64x2_make(a2[t], a3[t]), bt));
  }
  wasm_v128_store(o, r0); wasm_v128_store(o + 2, r1);
}
/* Eight dot products: rows a0..a3 against rows b0 and b1. o[2 i + j] = a_i . b_j */
static inline void dot4x2(const double *a0, const double *a1, const double *a2, const double *a3, const double *b0, const double *b1, int K, v128_t *o) {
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
  o[0] = hsum2(s0, s4); o[1] = hsum2(s1, s5); o[2] = hsum2(s2, s6); o[3] = hsum2(s3, s7);
  if (t < K) {
    v128_t y = wasm_f64x2_make(b0[t], b1[t]);
    o[0] = wasm_f64x2_add(o[0], wasm_f64x2_mul(wasm_v128_load64_splat(a0 + t), y));
    o[1] = wasm_f64x2_add(o[1], wasm_f64x2_mul(wasm_v128_load64_splat(a1 + t), y));
    o[2] = wasm_f64x2_add(o[2], wasm_f64x2_mul(wasm_v128_load64_splat(a2 + t), y));
    o[3] = wasm_f64x2_add(o[3], wasm_f64x2_mul(wasm_v128_load64_splat(a3 + t), y));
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
static inline void sub2(double *p, v128_t x) { wasm_v128_store(p, wasm_f64x2_sub(wasm_v128_load(p), x)); }

/* C[i][j] -= A[i] . B[j] for i < M, j < N (rows of length K; leading dimensions lda, ldb, ldc). */
static void gemm_nt_sub(int M, int N, int K, const double *A, int lda, const double *B, int ldb, double *C, int ldc) {
  v128_t o[4]; double q[4];
  int i = 0;
  for (; i + 3 < M; i += 4) {
    const double *a0 = A + (long)i * lda, *a1 = a0 + lda, *a2 = a1 + lda, *a3 = a2 + lda;
    double *c0 = C + (long)i * ldc, *c1 = c0 + ldc, *c2 = c1 + ldc, *c3 = c2 + ldc;
    int j = 0;
    for (; j + 1 < N; j += 2) {
      dot4x2(a0, a1, a2, a3, B + (long)j * ldb, B + (long)(j + 1) * ldb, K, o);
      sub2(c0 + j, o[0]); sub2(c1 + j, o[1]); sub2(c2 + j, o[2]); sub2(c3 + j, o[3]);
    }
    if (j < N) { dot4x1(a0, a1, a2, a3, B + (long)j * ldb, K, q); c0[j] -= q[0]; c1[j] -= q[1]; c2[j] -= q[2]; c3[j] -= q[3]; }
  }
  for (; i < M; i++) for (int j = 0; j < N; j++) C[(long)i * ldc + j] -= dot1(A + (long)i * lda, B + (long)j * ldb, K);
}

static inline double pivot(int j, double dk, double d0, double tol, int *zp, int *counts) {
  double scale = d0 < 0 ? -d0 : d0, ad = dk < 0 ? -dk : dk;
  if (ad <= tol * scale || scale == 0 || dk != dk || ad == __builtin_inf()) { zp[counts[0]++] = j; return scale > 0 ? scale : 1; }
  if (dk < 0) counts[1]++;
  return dk;
}

/* ---- the operations on block columns ------------------------------------------------------------- */

/*
 * Factor one block column: P holds nr rows of w values, its first w rows are the diagonal block. D and diag0 point
 * at the first of its columns, whose equation number is j0. counts[0] = zero pivots so far (their equations in zp),
 * counts[1] = negative pivots.
 */
SHARED void factor_block(double *P, int nr, int w, double *D, const double *diag0, int j0, double tol, int *zp, int *counts) {
  double WD[NB * NB], inv[NB], q[4];
  for (int k0 = 0; k0 < w; k0 += IB) {
    int k1 = imin(w, k0 + IB);
    if (k0 > 0) gemm_nt_sub(nr - k0, k1 - k0, k0, P + (long)k0 * w, w, WD + (long)k0 * w, w, P + (long)k0 * w + k0, w);
    /* The diagonal sub-block, row by row. */
    for (int k = k0; k < k1; k++) {
      double *r = P + (long)k * w, *wk = WD + (long)k * w;
      for (int t = k0; t < k; t++) r[t] = (r[t] - dot1(r + k0, WD + (long)t * w + k0, t - k0)) * inv[t];
      double dk = r[k];
      for (int t = k0; t < k; t++) { wk[t] = r[t] * D[t]; dk -= r[t] * wk[t]; }
      D[k] = pivot(j0 + k, dk, diag0[k], tol, zp, counts);
      inv[k] = 1 / D[k];
      r[k] = 1;
    }
    /* The rows below the sub-block. */
    int i = k1;
    for (; i + 3 < nr; i += 4) {
      double *r0 = P + (long)i * w + k0, *r1 = r0 + w, *r2 = r1 + w, *r3 = r2 + w;
      for (int k = k0; k < k1; k++) {
        int u = k - k0; double e = inv[k];
        dot4x1(r0, r1, r2, r3, WD + (long)k * w + k0, u, q);
        r0[u] = (r0[u] - q[0]) * e; r1[u] = (r1[u] - q[1]) * e; r2[u] = (r2[u] - q[2]) * e; r3[u] = (r3[u] - q[3]) * e;
      }
    }
    for (; i < nr; i++) {
      double *r = P + (long)i * w + k0;
      for (int k = k0; k < k1; k++) r[k - k0] = (r[k - k0] - dot1(r, WD + (long)k * w + k0, k - k0)) * inv[k];
    }
    /* D-scaled copies of the finished columns, for the later sub-blocks. */
    for (int k = k1; k < w; k++) { double *r = P + (long)k * w, *wk = WD + (long)k * w; for (int t = k0; t < k1; t++) wk[t] = r[t] * D[t]; }
  }
}

/*
 * Subtract the contributions of g factored block columns (g <= GROUP), in their order, from another block column C of
 * width w and nr rows. For each: its width K[q], its D at Dk[q], and L[q], the row of it that matches the first row of C.
 * Taking several at once, a few rows of C at a time, keeps those rows in the cache instead of fetching C again for each.
 */
#define GROUP 4        /* the same number is in src/fe/fronts.ts */
#define CHUNK 48
SHARED void update_block(double *C, int nr, int w, int g, const double *const *L, const int *K, const double *const *Dk) {
  double B[GROUP][NB * NB];
  for (int q = 0; q < g; q++) for (int j = 0; j < w; j++) { int k = K[q]; const double *r = L[q] + (long)j * k, *d = Dk[q]; double *b = B[q] + (long)j * k; for (int t = 0; t < k; t++) b[t] = r[t] * d[t]; }
  /* The diagonal block is updated as a square; what lands above its diagonal is never read. */
  for (int i = 0; i < nr; i += CHUNK) {
    int h = imin(CHUNK, nr - i);
    for (int q = 0; q < g; q++) gemm_nt_sub(h, w, K[q], L[q] + (long)i * K[q], K[q], B[q], K[q], C + (long)i * w, w);
  }
}

/*
 * Add one block column of a child's update matrix (block b of m rows, stored at S) to its parent's front, whose pivot part
 * is at P (c columns, nr rows) and whose update part is at C. rel gives the row of the parent for each of the child's m rows.
 * A block of the parent takes part only where own[block] != 0 (own == 0: all); then P and C are not used and at[block]
 * points at the block instead (at == 0: P and C are used). Blocks are counted through: pivot blocks, then update blocks.
 */
SHARED void extend_add(const double *S, int b, int m, const int *rel, double *P, double *C, int c, int nr, const int *at) {
  int j0 = b * NB, w = imin(m - j0, NB), np = (c + NB - 1) / NB;
  int runs = 0, from[NB], len[NB], tw[NB];
  double *to[NB];                                   /* address of (parent row 0, first column of the run) */
  for (int j = 0; j < w;) {
    int q = rel[j0 + j], cb = q >= c, base = cb ? c : 0, B = (q - base) / NB, r0 = base + B * NB, width = imin((cb ? nr : c) - r0, NB), l = 1;
    while (j + l < w && rel[j0 + j + l] == q + l && q + l < r0 + width) l++;
    double *block;
    if (at) block = (double *)(unsigned long)(unsigned)at[cb ? np + B : B];
    else {
      /* Offset of block B: the blocks before it have NB columns each. */
      long rows = cb ? nr - c : nr;
      block = (cb ? C : P) + (long)B * NB * rows - (long)NB * NB * B * (B - 1) / 2;
    }
    if (block) { from[runs] = j; len[runs] = l; tw[runs] = width; to[runs] = block - (long)r0 * width + (q - r0); runs++; }
    j += l;
  }
  for (int i = 0; i < m - j0; i++) {
    const double *s = S + (long)i * w;
    long ri = rel[j0 + i];
    for (int k = 0; k < runs && from[k] <= i; k++) {
      double *d = to[k] + ri * tw[k]; const double *a = s + from[k];
      int n = imin(len[k], i - from[k] + 1), t = 0;                    /* only the lower triangle */
      for (; t + 1 < n; t += 2) wasm_v128_store(d + t, wasm_f64x2_add(wasm_v128_load(d + t), wasm_v128_load(a + t)));
      if (t < n) d[t] += a[t];
    }
  }
}

static inline void zero(double *p, long n) { v128_t z = wasm_f64x2_splat(0); long i = 0; for (; i + 1 < n; i += 2) wasm_v128_store(p + i, z); if (i < n) p[i] = 0; }
/* Values in the block columns of a lower trapezoid with `cols` columns and `rows` rows. */
static inline long trapezoid(long cols, long rows) { long s = 0; for (long k = 0; k < cols; k += NB) s += (rows - k) * (cols - k < NB ? cols - k : NB); return s; }

/*
 * Factor the fronts seq[q0 .. q1-1], in this order (children before parents). For front s: nc, nm columns and rows below;
 * col the first equation; x, cb where its pivot and update parts start (in doubles from X and CB); a0[s] .. a0[s+1] its
 * matrix entries (values in vals, place in the pivot part in apos); kids[kid0[s] .. kid0[s+1]] its children;
 * rel[rel0[s] ...] the places of its rows below in the parent's front.
 */
EXPORT void factor_fronts(int q0, int q1, const int *seq, const int *nc, const int *nm, const int *col, const int *x, const int *cb,
                          const int *a0, const int *apos, const double *vals, const int *kid0, const int *kids, const int *rel0, const int *rel,
                          double *X, double *CB, double *D, const double *diag0, double tol, int *zp, int *counts) {
  for (int q = q0; q < q1; q++) {
    int s = seq[q], c = nc[s], m = nm[s], nr = c + m, f = col[s];
    double *P = X + (unsigned)x[s], *C = CB + (unsigned)cb[s];
    zero(P, trapezoid(c, nr)); zero(C, trapezoid(m, m));
    for (int p = a0[s]; p < a0[s + 1]; p++) P[apos[p]] += vals[p];
    for (int k = kid0[s]; k < kid0[s + 1]; k++) {
      int h = kids[k], mh = nm[h];
      const double *S = CB + (unsigned)cb[h];
      for (int b = 0; b * NB < mh; b++) { extend_add(S, b, mh, rel + rel0[h], P, C, c, nr, 0); S += (long)(mh - b * NB) * imin(mh - b * NB, NB); }
    }
    /* Groups of pivot blocks: each block is factored after the updates from its group, then the group updates the rest. */
    int np = (c + NB - 1) / NB;
    const double *L[GROUP], *Dk[GROUP]; int K[GROUP];
    double *Pg = P;                                   /* first block of the group */
    for (int g0 = 0; g0 < np; g0 += GROUP) {
      int g1 = imin(np, g0 + GROUP);
      double *Pb = Pg, *start[GROUP];
      for (int b = g0; b < g1; b++) {
        int k0 = b * NB, w = imin(c - k0, NB), g = b - g0;
        for (int q = 0; q < g; q++) L[q] = start[q] + (long)(k0 - (g0 + q) * NB) * K[q];
        if (g) update_block(Pb, nr - k0, w, g, L, K, Dk);
        factor_block(Pb, nr - k0, w, D + f + k0, diag0 + f + k0, f + k0, tol, zp, counts);
        start[g] = Pb; K[g] = w; Dk[g] = D + f + k0;
        Pb += (long)(nr - k0) * w;
      }
      int g = g1 - g0;
      double *T = Pb;
      for (int j = g1 * NB; j < c; j += NB) { int wj = imin(c - j, NB); for (int q = 0; q < g; q++) L[q] = start[q] + (long)(j - (g0 + q) * NB) * K[q]; update_block(T, nr - j, wj, g, L, K, Dk); T += (long)(nr - j) * wj; }
      double *U = C;
      for (int j = 0; j < m; j += NB) { int wj = imin(m - j, NB); for (int q = 0; q < g; q++) L[q] = start[q] + (long)(c + j - (g0 + q) * NB) * K[q]; update_block(U, m - j, wj, g, L, K, Dk); U += (long)(m - j) * wj; }
      Pg = Pb;
    }
  }
}

/* ---- solution ------------------------------------------------------------------------------------- */
/*
 * Solve L D Lᵀ x = b in place for k right-hand sides (x holds them one after the other, n values each). Y: k (maxRows + 1)
 * doubles of scratch. Each right-hand side goes through the same operations as when it is solved alone.
 */
EXPORT void solve(int ns, const int *nc, const int *nm, const int *col, const int *xo, const int *rel0, const int *rows,
                  const double *X, const double *D, double *x, int n, int k, double *Y, int maxRows) {
  int ly = (maxRows + 1) & ~1;
  double t0[NB], q[4]; v128_t o[4];
  for (int s = 0; s < ns; s++) {
    int c = nc[s], m = nm[s], nr = c + m, f = col[s];
    const int *R = rows + rel0[s];
    for (int r = 0; r < k; r++) {
      double *y = Y + (long)r * ly, *xr = x + (long)r * n;
      for (int i = 0; i < c; i++) y[i] = xr[f + i];
      for (int i = 0; i < m; i++) y[c + i] = xr[R[i]];
    }
    const double *P = X + (unsigned)xo[s];
    for (int k0 = 0; k0 < c; k0 += NB) {
      int w = imin(c - k0, NB), i;
      for (int r = 0; r < k; r++) { double *y = Y + (long)r * ly + k0; for (int j = 1; j < w; j++) y[j] -= dot1(P + (long)j * w, y, j); }
      for (i = w; i + 3 < nr - k0; i += 4) {
        const double *a = P + (long)i * w;
        int r = 0;
        for (; r + 1 < k; r += 2) {
          double *y = Y + (long)r * ly + k0, *z = y + ly;
          dot4x2(a, a + w, a + 2 * w, a + 3 * w, y, z, w, o);
          for (int e = 0; e < 4; e++) { y[i + e] -= wasm_f64x2_extract_lane(o[e], 0); z[i + e] -= wasm_f64x2_extract_lane(o[e], 1); }
        }
        if (r < k) { double *y = Y + (long)r * ly + k0; dot4x1(a, a + w, a + 2 * w, a + 3 * w, y, w, q); for (int e = 0; e < 4; e++) y[i + e] -= q[e]; }
      }
      for (; i < nr - k0; i++) for (int r = 0; r < k; r++) { double *y = Y + (long)r * ly + k0; y[i] -= dot1(P + (long)i * w, y, w); }
      P += (long)(nr - k0) * w;
    }
    for (int r = 0; r < k; r++) {
      double *y = Y + (long)r * ly, *xr = x + (long)r * n;
      for (int i = 0; i < c; i++) xr[f + i] = y[i];
      for (int i = 0; i < m; i++) xr[R[i]] = y[c + i];
    }
  }
  for (int r = 0; r < k; r++) { double *xr = x + (long)r * n; for (int j = 0; j < n; j++) xr[j] /= D[j]; }
  for (int s = ns - 1; s >= 0; s--) {
    int c = nc[s], m = nm[s], nr = c + m, f = col[s];
    const int *R = rows + rel0[s];
    for (int r = 0; r < k; r++) {
      double *y = Y + (long)r * ly; const double *xr = x + (long)r * n;
      for (int i = 0; i < c; i++) y[i] = xr[f + i];
      for (int i = 0; i < m; i++) y[c + i] = xr[R[i]];
    }
    for (int k0 = (c - 1) / NB * NB; k0 >= 0; k0 -= NB) {
      int w = imin(c - k0, NB), h = nr - k0;
      const double *P = X + (unsigned)xo[s] + (long)k0 * nr - (long)k0 * (k0 - NB) / 2;
      for (int r = 0; r < k; r++) {
        double *y = Y + (long)r * ly + k0;
        for (int u = 0; u < w; u++) t0[u] = 0;
        int i = w;
        for (; i + 3 < h; i += 4) {
          const double *a = P + (long)i * w, *b = a + w, *d = b + w, *e = d + w;
          v128_t y0 = wasm_f64x2_splat(y[i]), y1 = wasm_f64x2_splat(y[i + 1]), y2 = wasm_f64x2_splat(y[i + 2]), y3 = wasm_f64x2_splat(y[i + 3]);
          int u = 0;
          for (; u + 1 < w; u += 2) {
            v128_t t = wasm_v128_load(t0 + u);
            t = wasm_f64x2_add(t, wasm_f64x2_mul(wasm_v128_load(a + u), y0)); t = wasm_f64x2_add(t, wasm_f64x2_mul(wasm_v128_load(b + u), y1));
            t = wasm_f64x2_add(t, wasm_f64x2_mul(wasm_v128_load(d + u), y2)); t = wasm_f64x2_add(t, wasm_f64x2_mul(wasm_v128_load(e + u), y3));
            wasm_v128_store(t0 + u, t);
          }
          if (u < w) t0[u] = (((t0[u] + a[u] * y[i]) + b[u] * y[i + 1]) + d[u] * y[i + 2]) + e[u] * y[i + 3];
        }
        for (; i < h; i++) { const double *a = P + (long)i * w; for (int u = 0; u < w; u++) t0[u] += a[u] * y[i]; }
        for (int j = w - 1; j >= 0; j--) { double v = y[j] - t0[j]; y[j] = v; const double *a = P + (long)j * w; for (int u = 0; u < j; u++) t0[u] += a[u] * v; }
      }
    }
    for (int r = 0; r < k; r++) { const double *y = Y + (long)r * ly; double *xr = x + (long)r * n; for (int i = 0; i < c; i++) xr[f + i] = y[i]; }
  }
}
