#pragma bank 255
// The crane.
//
// Positions are 9.7 fixed point pixels (FIXED(1) == 128): claw_x runs across, claw_depth into the
// cabinet (down the screen), and claw_height above the floor. One round goes through the phases
//
//   IDLE -> MOVE -> DROP -> CLOSE -> LIFT -> CARRY -> OPEN -> IDLE, or the prize reveal
//
// How well the claw holds is decided once, as it closes (resolve_grab). A weak grip picks the
// point of the journey home at which the prize will slip.
#include "core.h"
#define FIXED(n) ((int16_t)((n) * 128))
#define FLOOR_ROW 7
#define PIT_TILE_BASE 80 // prize tiles start here

enum { IDLE, MOVE, DROP, CLOSE, LIFT, CARRY, OPEN };

// phase_frames counts loops since the phase began. `grip` and `cd0` are unused.
static uint8_t phase, machine, first_prize, grip, perfect_grab, has_moved, prize_won,
    won_by_bounce_in, dropped, hover_id, jitter, early_by, cd0;
static uint16_t phase_frames, time_left;
static int16_t claw_x, claw_depth, claw_height, speed_x, speed_depth, swing_offset, swing_speed;

// Journey progress, 0..256, at which the held prize falls (999 = never)
static uint16_t slip_point;
static uint8_t holding, falling;
static Pit held_prize, falling_prize;
static uint8_t target_index, target_distance;

// A falling prize: position, speed, bounce count, and whether it is heading into the chute
static int16_t fall_x, fall_depth, fall_height, fall_speed;
static uint8_t bounces, over_chute;

// The straight line back to the chute, with 8 extra bits of precision
static int32_t carry_x, carry_depth, carry_step_x, carry_step_depth;
static uint8_t carry_steps, carry_step;

// Each of the three machines has its own converted screen
static const uint8_t *const machine_maps[3] = {crane0_map, crane1_map, crane2_map};
static const uint8_t *const machine_attrs[3] = {crane0_at, crane1_at, crane2_at};
static uint8_t map_bank;
static const char *const weight_names[4] = {"LIGHT", "MEDIUM", "HEAVY", "VERY HEAVY"};

// Grip lost to weight, by rarity (in 256ths)
static const uint8_t rarity_penalty[4] = {0, 15, 33, 51};

// Two lines in the bottom panel
static void set_message(const char *a, const char *b) {
    clear_rect(WN, 1, 1, 18, 2);
    print_text(WN, 1, 1, a, PLAIN);
    print_text(WN, 1, 2, b, DIM);
}

// Tiles taken up by the chute, where no prize may rest
static uint8_t in_chute_area(uint8_t tx, uint8_t ty) {
    return tx < 5 && ty > 9;
}

// Resting prizes are background tiles, so they cost no sprites. Nearer rows are drawn last and
// overlap the ones behind.
static void redraw_pit(void) {
    uint8_t ty, i, j, n = progress.npit[machine];
    Pit *p;
    maprect(map_bank, machine_maps[machine] + 140, machine_attrs[machine] + 140, 0, FLOOR_ROW, 20,
            7);
    for (ty = FLOOR_ROW; ty < 13; ty++)
        for (p = progress.pit[machine], i = n; i; i--, p++)
            if (p->row == ty) {
                uint8_t a = p->gold ? 6 : prize_pal[p->id],
                        q = PIT_TILE_BASE + (p->id - first_prize) * 4;
                for (j = 0; j < 4; j++)
                    put_tile(BG, p->col + (j & 1), ty + (j >> 1), q + j, a);
            }
}

// Refill a crane that has fewer than 10 prizes. Rarer prizes are placed away from the chute, at
// most one epic at a time. Returns 1 if anything was added.
static uint8_t restock(void) {
    uint8_t n = progress.npit[machine], i, r, rar, id, tx, ty, ep = 0, c;
    uint16_t k;
    Pit *p;
    if (n >= 10)
        return 0;
    for (i = 0; i < n; i++)
        if (prize_rar[progress.pit[machine][i].id] == 3)
            ep = 1;
    for (k = 0; n < PITMAX && k < 400; k++) {
        // Rarity odds out of 256: epic 9, rare 29, uncommon 72, common 146
        r = rand();
        rar = r < 9 ? 3 : r < 38 ? 2 : r < 110 ? 1 : 0;
        if (rar == 3 && ep)
            continue;
        if (rar > 1) {
            tx = 9 + random_below(9);
            ty = FLOOR_ROW + random_below(4);
        } else {
            tx = 1 + random_below(17);
            ty = FLOOR_ROW + random_below(6);
        }
        if (in_chute_area(tx, ty))
            continue;

        // Keep prizes apart, allowing tighter rows if space is hard to find
        c = k < 150 ? 2 : 1;
        for (i = 0, p = progress.pit[machine]; i < n; i++, p++) {
            int8_t dx = p->col - tx, dy = p->row - ty;
            if (dx < 2 && dx > -2 && dy < (int8_t)c && dy > -(int8_t)c)
                break;
        }
        if (i < n)
            continue;

        // 40% of the time, prefer a prize the player does not own yet
        c = (uint8_t)rand() < 102;
        for (i = 0; i < 60; i++) {
            id = first_prize + random_below(10);
            if (prize_rar[id] == rar && (!c || i > 30 || !owned_count(id)))
                break;
        }
        if (i == 60)
            continue;
        p->id = id;
        p->gold = (uint8_t)rand() < 8;
        p->col = tx;
        p->row = ty;
        n++;
        if (rar == 3)
            ep = 1;
    }
    progress.npit[machine] = n;
    return 1;
}

// Wait for the next play. A player with under $10 and nothing to sell is given $30.
static void go_idle(const char *note) {
    char *p;
    phase = IDLE;
    phase_frames = 0;
    if (progress.coins >= set_cost[machine]) {
        p = append(text_buf, "$");
        p = append_number(p, set_cost[machine]);
        append(p, " A PLAY");
        set_message(note ? note : text_buf, "A:PLAY  B:LEAVE");
    } else if (progress.coins < 10 && !spare_count()) {
        addcoins(30);
        save();
        sfx(FX_COIN);
        set_message(note ? note : "ON THE HOUSE", "HERE IS $30. A:OK");
    } else
        set_message(note ? note : "NEED COINS",
                    spare_count() ? "SELL YOUR SPARES" : "TRY A CHEAPER ONE");
    money(WN, 1);
}

// Find the nearest prize under the claw. Sets target_index and target_distance (distance squared
// / 4) and returns 0 if nothing is in reach. Depth distance counts for more than sideways.
static uint8_t find_target(void) {
    uint8_t i, n = progress.npit[machine];
    int16_t cx = (claw_x + swing_offset) >> 6, cg = claw_depth >> 6;
    uint16_t best = 576;
    Pit *p = progress.pit[machine];
    for (i = 0; i < n; i++, p++) {
        int16_t dx = cx - ((int16_t)p->col * 16 + 16), dz;
        uint16_t d;
        if (dx > 23 || dx < -23)
            continue;
        dz = cg - ((int16_t)p->row * 16 + 28);
        if (dz > 23 || dz < -23)
            continue;
        d = (uint16_t)(dx * dx) + (((uint16_t)(dz * dz) * 85u) >> 6);
        if (d < best) {
            best = d;
            target_index = i;
        }
    }
    if (best == 576)
        return 0;
    target_distance = (uint8_t)(best >> 2);
    return 1;
}

// Damped pendulum: the claw lags behind the cart when `push` accelerates it
static void swing(int16_t push) {
    swing_speed -= ((swing_offset * 6) >> 8) + ((swing_speed * 9) >> 8) + push;
    swing_offset += swing_speed;
}

// --- scene ---
void crane_enter(void) BANKED {
    machine = sel_machine;
    first_prize = machine * 10;
    song(2);
    if (machine == 0) {
        SCREEN(crane0, CRANE0, 20, 14);
        map_bank = BANK(as_scr_crane0);
    } else if (machine == 1) {
        SCREEN(crane1, CRANE1, 20, 14);
        map_bank = BANK(as_scr_crane1);
    } else {
        SCREEN(crane2, CRANE2, 20, 14);
        map_bank = BANK(as_scr_crane2);
    }
    vtiles(BANK(as_prize), prize_bg + (uint16_t)first_prize * 64, BG_TILE_ADDR(PIT_TILE_BASE), 0,
           40);
    next_window_y = 112;
    box(WN, 0, 0, 20, 4);
    {
        uint8_t i;
        for (i = 0; i < 20; i++)
            WIN_ATTR[i] |= 0x80;
    }
    restock();
    redraw_pit();
    claw_x = FIXED(20);
    claw_depth = FIXED(104);
    claw_height = FIXED(34);
    speed_x = speed_depth = swing_offset = swing_speed = 0;
    holding = falling = prize_won = dropped = jitter = 0;
    go_idle(0);
}

// Let go of the held prize. `chute` is set when this is the deliberate drop at the end. A prize
// that slips while over the chute area still wins (the "lucky drop").
static void release_prize(uint8_t chute) {
    falling_prize = held_prize;
    fall_x = claw_x + swing_offset;
    fall_depth = claw_depth;
    fall_height = claw_height - FIXED(6);
    fall_speed = 0;
    bounces = 0;
    over_chute = chute || (fall_x < FIXED(35) && claw_depth > FIXED(92));
    won_by_bounce_in = !chute;
    holding = 0;
    falling = 1;
    jitter = 0;
}

// Gravity, up to two bounces, then settle on the nearest free tile. A prize over the chute is
// steered into it instead.
static void update_falling(void) {
    uint8_t i, tx, ty, n;
    fall_speed += 20;
    fall_height -= fall_speed;
    if (over_chute) {
        fall_x += (FIXED(20) - fall_x) / 5;
        fall_depth += (FIXED(104) - fall_depth) / 5;
        // Stop before the prize drops further than the panel's solid top border can hide
        if (fall_height < FIXED(-9)) {
            prize_won = 1;
            dropped = 0;
            falling = 0;
            sfx(FX_THUD);
            set_message(won_by_bounce_in ? "LUCKY DROP!" : "IN THE CHUTE!", "");
        }
        return;
    }
    if (fall_height <= 0) {
        fall_height = 0;
        if (bounces++ < 2) {
            fall_speed = -(int16_t)(((int32_t)fall_speed * 102) >> 8);
            sfx(FX_THUD);
            return;
        }
        {
            int16_t a = ((fall_x + FIXED(4)) >> 10) - 2 + random_below(3),
                    b = (fall_depth - FIXED(10)) >> 10;
            tx = a < 1 ? 1 : a > 17 ? 17 : (uint8_t)a;
            ty = b < FLOOR_ROW ? FLOOR_ROW : b > 12 ? 12 : (uint8_t)b;
        }
        if (in_chute_area(tx, ty))
            tx = 5;
        n = progress.npit[machine];
        for (i = 0; i < n; i++)
            if (progress.pit[machine][i].col == tx && progress.pit[machine][i].row == ty) {
                tx = tx < 17 ? tx + 1 : 9;
                i = 255;
            }
        falling_prize.col = tx;
        falling_prize.row = ty;
        if (n < PITMAX) {
            progress.pit[machine][n] = falling_prize;
            progress.npit[machine]++;
        }
        falling = 0;
        redraw_pit();
        save();
    }
}

// `p` is journey progress, 0..256. The prize jitters shortly before it goes.
static void check_slip(uint8_t p) {
    if (!holding)
        return;
    if (p > slip_point) {
        sfx(FX_SLIP);
        dropped = 1;
        release_prize(0);
        set_message("IT SLIPPED!", "");
        return;
    }
    jitter = slip_point < 256 && slip_point - p < 38 ? (uint8_t)(phase_frames >> 1) & 1 : 0;
}

// Decide what the closing claw has caught. `q` says whether a prize is within reach.
static void resolve_grab(uint8_t q) {
    int16_t v;
    uint8_t i, n;
    char *p;
    prize_won = 0;
    slip_point = 999;
    holding = 0;
    if (!q || early_by > 16) {
        set_message(q ? "TOO EARLY!" : "MISSED!", "");
        return;
    }
    held_prize = progress.pit[machine][target_index];

    // Grip strength in 256ths: a base of 87, plus accuracy (acc_tab), plus a timing bonus or
    // penalty, minus weight, plus a bonus for a completed set, plus or minus some luck.
    // Below 174 the prize will slip somewhere on the way.
    v = 87 + acc_tab[target_distance] +
        (perfect_grab   ? 51
         : early_by > 8 ? -36
                        : 0) -
        rarity_penalty[prize_rar[held_prize.id]] + (set_found(machine) == 10 ? 15 : 0) +
        (int16_t)random_below(88) - 44;
    if (v < 0)
        v = 0;
    if (v < 174)
        slip_point = slip_tab[(uint8_t)v];
    holding = 1;
    n = --progress.npit[machine];
    for (i = target_index; i < n; i++)
        progress.pit[machine][i] = progress.pit[machine][i + 1];
    redraw_pit();
    p = append(text_buf, "GRIP ");
    n = v >= 256 ? 10 : (uint8_t)((v * 10 + 128) >> 8);
    if (!n)
        n = 1;
    for (i = 0; i < 10; i++)
        *p++ = i < n ? '#' : '-';
    *p = 0;
    set_message(perfect_grab ? "PERFECT GRIP!" : v > 192 ? "GOT IT!" : "HOLD ON...", text_buf);
}

// Integer square root, rounded down
static uint8_t int_sqrt(uint16_t v) {
    uint8_t r = 0;
    while ((uint16_t)(r + 1) * (r + 1) <= v)
        r++;
    return r;
}

// Called every loop: falling prize, cabinet lights, then whatever the current phase needs
void crane_update(void) BANKED {
    uint8_t q, c = set_cost[machine];
    int16_t ox;
    char b[4];
    phase_frames++;
    if (falling)
        update_falling();
    {
        uint8_t bl = (uint8_t)scene_frames >> 4 & 1, i;
        uint8_t *d = bg_colours + 60;
        static uint8_t last;
        if (bl != last) {
            last = bl;
            for (i = 0; i < 2; i++) {
                q = d[i];
                d[i] = d[i + 2];
                d[i + 2] = q;
            }
        }
    } // chasing lights
    if (phase == IDLE && shown_coins != progress.coins)
        money(WN, 1);
    switch (phase) {
    // Waiting for A (pay and play) or B (leave)
    case IDLE:
        swing(0);
        if (PRESSED(J_B)) {
            sfx(FX_BACK);
            next_scene = S_HUB;
            return;
        }
        if (PRESSED(J_A) && phase_frames > 8) {
            if (progress.coins < c) {
                if (progress.coins < 10 && !spare_count())
                    go_idle(0);
                else
                    sfx(FX_NO);
                return;
            }
            progress.coins -= c;
            shown_coins = progress.coins;
            progress.plays++;
            q = restock();
            if (q)
                redraw_pit();
            save();
            sfx(FX_COIN);
            phase = MOVE;
            phase_frames = 0;
            time_left = 1200;
            hover_id = 254;
            has_moved = 0;
            dropped = 0;
            set_message(q ? "RESTOCKED!" : "GO!", "A:DROP CLAW");
        }
        break;

    // Player steers for up to 20 seconds (time_left is in frames)
    case MOVE:
        ox = speed_x;
        if (held & J_RIGHT)
            speed_x += 12;
        else if (held & J_LEFT)
            speed_x -= 12;
        else
            speed_x -= speed_x / 5 + (speed_x > 0) - (speed_x < 0);
        if (speed_x > 122)
            speed_x = 122;
        if (speed_x < -122)
            speed_x = -122;
        if (held & J_DOWN)
            speed_depth += 10;
        else if (held & J_UP)
            speed_depth -= 10;
        else
            speed_depth -= speed_depth / 5 + (speed_depth > 0) - (speed_depth < 0);
        if (speed_depth > 96)
            speed_depth = 96;
        if (speed_depth < -96)
            speed_depth = -96;
        claw_x += speed_x;
        if (claw_x < FIXED(18)) {
            claw_x = FIXED(18);
            speed_x = 0;
        }
        if (claw_x > FIXED(144)) {
            claw_x = FIXED(144);
            speed_x = 0;
        }
        claw_depth += speed_depth;
        if (claw_depth < FIXED(68)) {
            claw_depth = FIXED(68);
            speed_depth = 0;
        }
        if (claw_depth > FIXED(110)) {
            claw_depth = FIXED(110);
            speed_depth = 0;
        }
        swing(((speed_x - ox) * 218) >> 8);
        if (held & 0x0F) {
            has_moved = 1;
            if (!((uint8_t)phase_frames & 15))
                sfx(FX_CREAK);
        }
        time_left--;

        // Describe the prize under the claw, redrawing only when it changes
        if (has_moved && !((uint8_t)phase_frames & 3)) {
            uint8_t k = 255;
            if (find_target()) {
                Pit *p = &progress.pit[machine][target_index];
                k = p->id | (p->gold ? 128 : 0);
            }
            if (k != hover_id) {
                hover_id = k;
                if (k == 255)
                    set_message("", "A:DROP CLAW");
                else {
                    char *p;
                    q = k & 31;
                    p = append(text_buf, k & 128 ? "GOLD! " : "");
                    if (owned_count(q)) {
                        p = append(p, "HAVE ");
                        p = append_number(p, owned_count(q));
                    } else
                        p = append(p, "NEW");
                    p = append(p, "  ");
                    append(p, weight_names[prize_rar[q]]);
                    text_buf[18] = 0;
                    set_message("", text_buf);
                    if (k & 128) {
                        print_text(WN, 1, 1, "*", PLAIN);
                        print_text(WN, 2, 1, prize_name[q], PLAIN);
                    } else
                        print_text(WN, 1, 1, prize_name[q], PLAIN);
                }
            }
        }
        q = (uint8_t)((time_left + 59) / 60);
        b[0] = q > 9 ? '0' + q / 10 : ' ';
        b[1] = '0' + q % 10;
        b[2] = 0;
        print_text(WN, 17, 1, b, q < 6 ? BOLD : PLAIN);
        if (time_left < 360 && time_left % 60 == 0)
            sfx(FX_TIME);
        if ((PRESSED(J_A) && phase_frames > 8) || !time_left) {
            phase = DROP;
            phase_frames = 0;
            speed_x = speed_depth = 0;
            sfx(FX_DROP);
            set_message("", "A:GRAB NOW");
        }
        break;

    // The claw descends. A second press of A closes it early; closing just above a prize
    // (early_by <= 8 pixels) is a "perfect" grip.
    case DROP:
        swing(0);
        swing_offset -= swing_offset >> 6;
        claw_height -= 79;
        q = find_target();
        ox = q ? FIXED(6) : 0;
        {
            uint8_t early = PRESSED(J_A) && phase_frames > 5;
            if (claw_height <= ox || early) {
                if (claw_height < ox)
                    claw_height = ox;
                early_by =
                    early && claw_height > FIXED(6) ? (uint8_t)((claw_height - FIXED(6)) >> 7) : 0;
                perfect_grab = early && q && early_by <= 8;
                phase = CLOSE;
                phase_frames = 0;
                sfx(perfect_grab ? FX_PERFECT : FX_GRAB);
                resolve_grab(q);
            }
        }
        break;

    // Pause while the jaws shut
    case CLOSE:
        if (phase_frames > 22) {
            phase = LIFT;
            phase_frames = 0;
        }
        break;

    // Rise, then plan the trip back to the chute
    case LIFT:
        claw_height += 77;
        swing(0);
        if (claw_height >= FIXED(34))
            claw_height = FIXED(34);
        check_slip((uint8_t)(((claw_height - FIXED(6)) >> 5) * 11 >> 4)); // 0..77 of 256
        if (claw_height >= FIXED(34)) {
            int16_t ax = (FIXED(20) - claw_x) >> 7, ag = (FIXED(104) - claw_depth) >> 7;
            uint8_t d = int_sqrt((uint16_t)(ax * ax) + (uint16_t)(ag * ag));
            phase = CARRY;
            phase_frames = 0;
            carry_step = 0;
            carry_steps = (uint8_t)(((uint16_t)d * 135) >> 7);
            if (!carry_steps)
                carry_steps = 1;
            carry_x = (int32_t)claw_x << 8;
            carry_depth = (int32_t)claw_depth << 8;
            carry_step_x = (((int32_t)FIXED(20) - claw_x) << 8) / carry_steps;
            carry_step_depth = (((int32_t)FIXED(104) - claw_depth) << 8) / carry_steps;
        }
        break;

    // Travel home, then wait for the swinging to settle before opening
    case CARRY:
        if (carry_step < carry_steps) {
            carry_step++;
            carry_x += carry_step_x;
            carry_depth += carry_step_depth;
            claw_x = (int16_t)(carry_x >> 8);
            claw_depth = (int16_t)(carry_depth >> 8);
            if (!((uint8_t)phase_frames & 15))
                sfx(FX_CREAK);
            swing(phase_frames < 3 ? 64 : 0);
            check_slip((uint8_t)(77 + (uint16_t)carry_step * 178 / carry_steps));
        } else {
            claw_x = FIXED(20);
            claw_depth = FIXED(104);
            swing(0);
            if ((swing_offset < 192 && swing_offset > -192) || phase_frames > 400) {
                phase = OPEN;
                phase_frames = 0;
                if (holding) {
                    sfx(FX_GRAB);
                    release_prize(1);
                }
            }
        }
        break;

    // Result: a win goes to the reveal screen, otherwise back to IDLE
    case OPEN:
        swing(0);
        if (phase_frames > 24 && !falling) {
            if (prize_won) {
                won_id = falling_prize.id;
                won_gold = falling_prize.gold;
                won_by_bounce = won_by_bounce_in;
                next_scene = S_GET;
                prize_won = 0;
                return;
            }
            sfx(FX_LOSE);
            go_idle(dropped ? "SO CLOSE!" : "NO LUCK");
            dropped = 0;
        }
        break;
    }
}

// Claw, cart, cable (slanted when the claw swings), prizes in the air and the claw's shadow
void crane_draw(void) BANKED {
    int16_t cx = (claw_x + swing_offset + 64) >> 7, gx = (claw_x + 64) >> 7, gy = claw_depth >> 7,
            top = gy - 14 - (claw_height >> 7), y;
    int8_t lean = (int8_t)(cx - gx);
    uint8_t k;
    draw_sprites((phase == CLOSE && phase_frames > 6) || phase == LIFT || phase == CARRY
                     ? (holding ? SP_SHUT : SP_EMPTY)
                     : SP_OPEN,
                 3, cx - 12, top, 7);
    draw_sprites(SP_CART, 3, gx - 12, 16, 7);
    for (y = top - 16, k = 8; y > 8; y -= 16, k += 16)
        draw_sprites(SP_CABLE, 1, cx - 4 - (lean ? (int16_t)lean * k / (top - 16) : 0),
                     y < 20 ? 20 : y, 7);
    if (holding)
        draw_prize(held_prize.id, held_prize.gold, cx - 8 + jitter, top + 6);
    if (falling)
        draw_prize(falling_prize.id, falling_prize.gold, (fall_x >> 7) - 8,
                   (fall_depth >> 7) - 14 - (fall_height >> 7));
    if (phase != IDLE)
        draw_sprites(SP_SHADE, 3, cx - 12, gy - 11, 7);
}
