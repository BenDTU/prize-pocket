// Shared declarations for the Game Boy Color build.
//
// core.c is the "engine": it owns the screen, sprites, input and main loop, and lives in the
// always-mapped home bank. The other .c files are banked and hold the game itself. Each screen
// ("scene") provides three functions:
//
//   <name>_enter()   build the screen (runs while it is faded to black)
//   <name>_update()  game logic, once per loop
//   <name>_draw()    place the sprites for this loop
//
// Art, maps, palettes, lookup tables and music come from gen/assets.h, which conv.js writes
// from the browser version in web/. Change them there, not in gen/.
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
// Nothing is drawn straight to video memory. Scenes edit these copies, and the VBlank interrupt
// transfers the rows that changed.
// --- fixed work RAM (GDMA needs 16-byte alignment, OAM needs 256) ---
#define BG_MAP ((uint8_t *)0xD000) // background map copy, 32x18
#define BG_ATTR ((uint8_t *)0xD240)
#define WIN_MAP ((uint8_t *)0xD480) // window map copy, 32x13
#define WIN_ATTR ((uint8_t *)0xD620)
#define TILE_STAGING ((uint8_t *)0xD800) // 80 tiles
#define OAM_SECOND ((uint8_t *)0xDD00)

// Scene numbers, held in `scene` and `next_scene`
enum { S_TITLE, S_HOW, S_HUB, S_CRANE, S_GET, S_SHELF, S_MARKET, S_END };

// Text styles for print_text
enum { PLAIN = 0, DIM = 1, BOLD = 2 };

// Which map to draw into: the scrolling background, or the window used for the bottom panel
enum { BG = 0, WN = 1 };

#define TEXT_ATTR 0x0F // palette 7, tile bank 1
#define BG_TILE_ADDR(slot) (0x8800u + (uint16_t)(slot) * 16u)
#define OBJ_TILE_ADDR(slot) (0x8000u + (uint16_t)(slot) * 16u)

// HIST: price samples kept per prize for the market chart. PITMAX: prizes per crane.
#define HIST 48
#define PITMAX 16

// A prize lying in a crane: which one, whether it is a gold variant, and its tile position
typedef struct {
    uint8_t id, gold, col, row;
} Pit;

// Everything written to the battery save. `hist` must stay last: the two checksummed copies
// cover only the fields before it (see data.c).
typedef struct {
    uint8_t magic[4];
    uint32_t coins, earned;
    uint8_t own[30], gold[30];
    Pit pit[3][PITMAX];
    uint8_t npit[3];
    int16_t market_level[30], set_trend[3];
    uint8_t history_head, history_len;
    uint8_t event_kind, event_target, event_ticks;
    int16_t event_goal;
    uint16_t plays, wins;
    uint8_t music, sfx, seen_tutorial, done;
    uint8_t rtc[4];
    uint16_t sum;
    uint8_t hist[30][HIST];
} Save;

// The live game state
extern Save progress;

extern uint8_t T8, scene, next_scene, sel_machine, won_id, won_gold, won_by_bounce, first_visit,
    hub_just_entered;
extern uint16_t scene_frames;
extern uint8_t held, pressed, repeated;
extern uint32_t shown_coins;
extern uint8_t next_scroll_x, next_window_y, next_band1, next_band2, band1_line, band2_line;
extern uint8_t bg_colours[64], bg_colours_full[64];
extern char text_buf[40], ticker[72];
extern uint8_t market_ticked, market_has_news;

// --- video ---
// L is BG or WN. Coordinates are in 8x8 tiles unless noted.
// video
void put_tile(uint8_t L, uint8_t x, uint8_t y, uint8_t slot, uint8_t at) NONBANKED;
void print_text(uint8_t L, uint8_t x, uint8_t y, const char *s, uint8_t sty) NONBANKED;
void print_centred(uint8_t L, uint8_t y, const char *s, uint8_t sty) NONBANKED;
void clear_rect(uint8_t L, uint8_t x, uint8_t y, uint8_t w, uint8_t h) NONBANKED;
void box(uint8_t L, uint8_t x, uint8_t y, uint8_t w, uint8_t h) NONBANKED;

// Publish this loop's changes, wait for VBlank to apply them, then advance the sound
void commit(void) NONBANKED;
void frame(void) NONBANKED;

// memcpy from a ROM bank
void bcopy(uint8_t bank, void *d, const void *s, uint16_t n) NONBANKED;

// Upload n tiles from ROM to video memory, 80 per frame
void vtiles(uint8_t bank, const uint8_t *src, uint16_t dst, uint8_t vb, uint16_t n) NONBANKED;
void vstage(uint16_t dst, uint8_t vb, uint8_t n) NONBANKED;
void maprect(uint8_t bank, const uint8_t *m, const uint8_t *a, uint8_t x, uint8_t y, uint8_t w,
             uint8_t h) NONBANKED;

// Load a complete converted screen: tiles, map, palettes and per-line palette changes
void screen(uint8_t bank, const uint8_t *tiles, uint8_t n, const uint8_t *m, const uint8_t *a,
            uint8_t w, uint8_t h, const uint8_t *pal, const uint8_t *ev, uint16_t evn) NONBANKED;
#define SCREEN(s, S, w, h)                                                                         \
    screen(BANK(as_scr_##s), s##_tiles, S##_N, s##_map, s##_at, w, h, s##_pal, s##_ev,             \
           sizeof(s##_ev))
uint8_t *evfind(uint8_t line) NONBANKED;

// Set one background colour (index 0-31) in both the live and unfaded palettes
void setcol(uint8_t i, uint16_t c) NONBANKED;

// A row of n 8x16 sprites starting at tile t, in screen pixels. Attribute bit 0x20 mirrors it.
void draw_sprites(uint8_t t, uint8_t n, int16_t x, int16_t y, uint8_t at) NONBANKED;
void draw_prize(uint8_t id, uint8_t g, int16_t x, int16_t y) NONBANKED;
void dirty(uint8_t L, uint8_t y0, uint8_t y1) NONBANKED;
int8_t sine(uint8_t a) NONBANKED; // sine, 64 steps, +-64

// text helpers
char *append(char *d, const char *s) NONBANKED;
char *append_number(char *d, uint32_t v) NONBANKED;
void money(uint8_t L, uint8_t y) NONBANKED;

// sound
void song(uint8_t n) NONBANKED; // 0 none, 1 hub, 2 crane, 3 market
void sfx(uint8_t n) NONBANKED;
void snd_init(void) NONBANKED;
void snd_sync(void) NONBANKED;

// game data
uint8_t random_below(uint8_t n) NONBANKED;

// Roughly bell-shaped random number in 8.8 fixed point, spread about 0.8
int16_t gauss(void) NONBANKED; // 8.8, spread about 0.8

// Current market price; gold variants are worth six times as much
uint16_t price(uint8_t id, uint8_t g) NONBANKED;
uint8_t owned_count(uint8_t id) NONBANKED;
uint8_t total_found(void) NONBANKED;
uint8_t set_found(uint8_t s) NONBANKED;
uint8_t spare_count(void) NONBANKED;
uint8_t is_set_open(uint8_t s) NONBANKED;
void addcoins(uint32_t n) NONBANKED;
extern const uint8_t set_cost[3], set_need[3];
extern const char *const set_name[3];
#define PRESSED(k) (pressed & (k))
#define PRESSED_OR_REPEATED(k) ((pressed | repeated) & (k))

// data.c: new game, market movement and the battery save
void fresh(void) BANKED;
void market_tick(void) BANKED;
void save(void) BANKED;
void load(void) BANKED;

#define SCENE(n)                                                                                   \
    void n##_enter(void) BANKED;                                                                   \
    void n##_update(void) BANKED;                                                                  \
    void n##_draw(void) BANKED;
SCENE(title) SCENE(how) SCENE(hub) SCENE(crane) SCENE(get) SCENE(shelf) SCENE(market) SCENE(end)
#endif
