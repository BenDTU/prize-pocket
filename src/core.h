#ifndef CORE_H
#define CORE_H
#include <gb/gb.h>
#include <gb/cgb.h>
#include <gb/hardware.h>
#include <gb/isr.h>
#include <stdint.h>
#include <string.h>
#include <rand.h>
#include "../gen/assets.h"

// --- fixed work RAM (GDMA needs 16-byte alignment, OAM needs 256) ---
#define MB_M ((uint8_t *)0xD000) // background map copy, 32x18
#define MB_A ((uint8_t *)0xD240)
#define MW_M ((uint8_t *)0xD480) // window map copy, 32x13
#define MW_A ((uint8_t *)0xD620)
#define STAGE ((uint8_t *)0xD800) // 80 tiles
#define OAM_B ((uint8_t *)0xDD00)

enum { S_TITLE, S_HOW, S_HUB, S_CRANE, S_GET, S_SHELF, S_MARKET, S_END };
enum { PLAIN = 0, DIM = 1, BOLD = 2 };
enum { BG = 0, WN = 1 };
#define TXA 0x0F // palette 7, tile bank 1
#define BGT(slot) (0x8800u + (uint16_t)(slot) * 16u)
#define OBT(slot) (0x8000u + (uint16_t)(slot) * 16u)
#define HIST 48
#define PITMAX 16

typedef struct {
    uint8_t id, g, tx, ty;
} Pit;
typedef struct {
    uint8_t magic[4];
    uint32_t coins, earned;
    uint8_t own[30], gold[30];
    Pit pit[3][PITMAX];
    uint8_t npit[3];
    int16_t x[30], tr[3];
    uint8_t hp, hn;
    uint8_t ek, ei, en;
    int16_t ev;
    uint16_t plays, wins;
    uint8_t music, sfx, met, done;
    uint8_t rtc[4];
    uint16_t sum;
    uint8_t hist[30][HIST];
} Save;
extern Save st;

extern uint8_t T8, scene, nxt, a_m, a_id, a_g, a_lucky, a_first, hub_new;
extern uint16_t T;
extern uint8_t keys, hit, rep;
extern uint32_t shown;
extern uint8_t n_scx, n_wy, n_band1, n_band2, band1_at, band2_at;
extern uint8_t bgp[64], bgo[64];
extern char sb[40], ticker[72];
extern uint8_t tick_new, tick_msg;

// video
void put(uint8_t L, uint8_t x, uint8_t y, uint8_t slot, uint8_t at) NONBANKED;
void pr(uint8_t L, uint8_t x, uint8_t y, const char *s, uint8_t sty) NONBANKED;
void ctr(uint8_t L, uint8_t y, const char *s, uint8_t sty) NONBANKED;
void clr(uint8_t L, uint8_t x, uint8_t y, uint8_t w, uint8_t h) NONBANKED;
void box(uint8_t L, uint8_t x, uint8_t y, uint8_t w, uint8_t h) NONBANKED;
void commit(void) NONBANKED;
void frame(void) NONBANKED;
void bcopy(uint8_t bank, void *d, const void *s, uint16_t n) NONBANKED;
void vtiles(uint8_t bank, const uint8_t *src, uint16_t dst, uint8_t vb, uint16_t n) NONBANKED;
void vstage(uint16_t dst, uint8_t vb, uint8_t n) NONBANKED;
void maprect(uint8_t bank, const uint8_t *m, const uint8_t *a, uint8_t x, uint8_t y, uint8_t w,
             uint8_t h) NONBANKED;
void screen(uint8_t bank, const uint8_t *tiles, uint8_t n, const uint8_t *m, const uint8_t *a,
            uint8_t w, uint8_t h, const uint8_t *pal, const uint8_t *ev, uint16_t evn) NONBANKED;
#define SCREEN(s, S, w, h)                                                                         \
    screen(BANK(as_scr_##s), s##_tiles, S##_N, s##_map, s##_at, w, h, s##_pal, s##_ev,             \
           sizeof(s##_ev))
uint8_t *evfind(uint8_t line) NONBANKED;
void setcol(uint8_t i, uint16_t c) NONBANKED;
void spr(uint8_t t, uint8_t n, int16_t x, int16_t y, uint8_t at) NONBANKED;
void prize(uint8_t id, uint8_t g, int16_t x, int16_t y) NONBANKED;
void dirty(uint8_t L, uint8_t y0, uint8_t y1) NONBANKED;
int8_t sn(uint8_t a) NONBANKED; // sine, 64 steps, +-64

// text helpers
char *cat(char *d, const char *s) NONBANKED;
char *num(char *d, uint32_t v) NONBANKED;
void money(uint8_t L, uint8_t y) NONBANKED;

// sound
void song(uint8_t n) NONBANKED; // 0 none, 1 hub, 2 crane, 3 market
void sfx(uint8_t n) NONBANKED;
void snd_init(void) NONBANKED;
void snd_sync(void) NONBANKED;

// game data
uint8_t rn(uint8_t n) NONBANKED;
int16_t gauss(void) NONBANKED; // 8.8, spread about 0.8
uint16_t price(uint8_t id, uint8_t g) NONBANKED;
uint8_t has(uint8_t id) NONBANKED;
uint8_t uniq(void) NONBANKED;
uint8_t setn(uint8_t s) NONBANKED;
uint8_t spare(void) NONBANKED;
uint8_t is_open(uint8_t s) NONBANKED;
void addcoins(uint32_t n) NONBANKED;
extern const uint8_t set_cost[3], set_need[3];
extern const char *const set_name[3];
#define HIT(k) (hit & (k))
#define AGAIN(k) ((hit | rep) & (k))

void fresh(void) BANKED;
void mk_tick(void) BANKED;
void save(void) BANKED;
void load(void) BANKED;

#define SCENE(n)                                                                                   \
    void n##_enter(void) BANKED;                                                                   \
    void n##_update(void) BANKED;                                                                  \
    void n##_draw(void) BANKED;
SCENE(title) SCENE(how) SCENE(hub) SCENE(crane) SCENE(get) SCENE(shelf) SCENE(market) SCENE(end)
#endif
