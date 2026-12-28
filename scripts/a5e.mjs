// a5e.mjs — A5E bridge for Argon Combat HUD

// ─── Утиліти ──────────────────────────────────────────────────────────────────

const getActivationType = (item) => {
    const actions = item?.system?.actions;
    if (!actions) return null;
    const first = Object.values(actions)[0];
    return first?.activation?.type ?? null;
};


function getDamageTypeIcon(damageType) {
    switch ((damageType ?? "").toLowerCase()) {
        case "acid":         return '<i class="fas fa-flask"></i>';
        case "bludgeoning":  return '<i class="fas fa-hammer"></i>';
        case "cold":         return '<i class="fas fa-snowflake"></i>';
        case "fire":         return '<i class="fas fa-fire"></i>';
        case "force":        return '<i class="fas fa-hand-sparkles"></i>';
        case "lightning":    return '<i class="fas fa-bolt"></i>';
        case "necrotic":     return '<i class="fas fa-skull"></i>';
        case "piercing":     return '<i class="fas fa-crosshairs"></i>';
        case "poison":       return '<i class="fas fa-skull-crossbones"></i>';
        case "psychic":      return '<i class="fas fa-brain"></i>';
        case "radiant":      return '<i class="fas fa-sun"></i>';
        case "slashing":     return '<i class="fas fa-cut"></i>';
        case "thunder":      return '<i class="fas fa-bell"></i>';
        case "healing":      return '<i class="fas fa-heart"></i>';
        default:             return '<i class="fas fa-sparkles"></i>';
    }
}

function getProficiencyIcon(prof) {
    if (prof >= 2)    return '<i style="margin-right:1ch;pointer-events:none" class="fas fa-check-double"></i>';
    if (prof === 1)   return '<i style="margin-right:1ch;pointer-events:none" class="fas fa-check"></i>';
    if (prof === 0.5) return '<i style="margin-right:1ch;pointer-events:none" class="fas fa-adjust"></i>';
    return '<i style="margin-right:1ch;pointer-events:none" class="far fa-circle"></i>';
}

// Стандартні опції довгого відпочинку — ті самі, що підставляє діалог a5e.
// Передавати лише restType не можна: тоді RestManager бачить "припаси не
// витрачено і не проігноровано" і за КОЖЕН довгий відпочинок додає рівень втоми
function longRestOptions() {
    const setting = (key) => {
        try { return !!game.settings.get("a5e", key); } catch (_err) { return false; }
    };
    const useSupply = setting("consumeSupplyByDefault") && !setting("simpleRests");
    return { restType: "long", consumeSupply: useSupply, haven: !useSupply, ignoreSupply: !useSupply };
}

function addSign(val) { return val >= 0 ? `+${val}` : `${val}`; }

// CONFIG.A5E значення — вже локалізовані рядки (performPreLocalization на i18nInit)
function localizeConfig(configKey, value) {
    const entry = CONFIG.A5E?.[configKey]?.[value];
    if (typeof entry === "string") return entry;
    return entry?.label ?? value ?? "";
}

// A5E range: число (фути) або дескриптор ("short"/"medium"/"long"/"fiveFeet"/"touch"/"self")
function rangeToFeet(range) {
    if (typeof range === "number") return range;
    const mapped = CONFIG.A5E?.rangeValues?.[range];
    if (typeof mapped === "number") return mapped;
    const num = Number(range);
    return Number.isFinite(num) && num > 0 ? num : null;
}

// A5E prepared: 0 — не підготовано, 1 — підготовано, 2 — завжди підготовано.
// Типу книги заклять (підготовка чи відомі закляття) система не зберігає,
// тож визначаємо по даних: книга, де є хоч одне підготоване закляття
// 1+ рівня, працює через підготовку (wizard) — непідготовані в ній ховаємо.
// "Завжди підготовані" книгу такою не роблять: вони бувають і в sorcerer.
// Книги без підготовки (sorcerer, innate) та замовляння показуємо повністю.
// Щоб візард без жодного підготованого не бачив усю книгу, є ще сигнал
// spellResources.maxPrepared (поле "Prepared Spells" у листі). Воно на весь
// актор, тож книгу через нього вважаємо підготовчою, лише коли вона одна.
function getSpellVisibilityFilter(actor) {
    const level    = (i) => Number(i.system?.level ?? 0);
    const prepared = (i) => Number(i.system?.prepared ?? 0);
    const book     = (i) => i.system?.spellBook ?? "";
    const spells   = actor.items.filter(i => i.type === "spell");
    const preparingBooks = new Set(spells
        .filter(i => level(i) > 0 && prepared(i) === 1)
        .map(book));
    const books = new Set(spells.map(book));
    if (books.size === 1 && Number(actor.system?.spellResources?.maxPrepared ?? 0) > 0)
        books.forEach(b => preparingBooks.add(b));
    return (i) => level(i) === 0 || prepared(i) > 0 || !preparingBooks.has(book(i));
}

// Скільки футів в одній клітинці сцени — щоб перевести швидкість A5E (фути)
// у квадратики шкали руху. Ядро рахує пройдене як cost / grid.distance, тобто
// в клітинках за будь-яких одиниць, тож нам треба лише правильно порахувати
// максимум. Сітці віримо, тільки коли одиниці — фути чи метри: у сцени без
// одиниць (напр. стандартна "Foundry Virtual Tabletop": distance 1, units "")
// 30 футів інакше ставали 30 квадратиками. Решта — стандартні 5 футів
const FEET_UNITS  = new Set(["ft", "feet", "foot", "'", "фт", "фут", "футів"]);
const METER_UNITS = new Set(["m", "meter", "meters", "metre", "metres", "м", "метр", "метрів"]);
function feetPerSquare(grid = canvas?.scene?.grid) {
    const distance = Number(grid?.distance) || 0;
    const units    = String(grid?.units ?? "").trim().toLowerCase().replace(/\.$/, "");
    if (distance > 0 && FEET_UNITS.has(units))  return distance;
    if (distance > 0 && METER_UNITS.has(units)) return distance / 1.5 * 5;
    return 5;
}

// ─── Ініціалізація ─────────────────────────────────────────────────────────────

export function initConfig() {

    // Argon сам обробляє оновлення точково: перемальовує потрібну кнопку
    // (а render() перезапускає activateListeners, тож наші класи й крапки
    // підготованості оновлюються самі), і робить повний refresh на
    // create/delete через _checkItemCount. Нам лишається лише той випадок,
    // якого ядро не знає: коли предмет змінює панель/категорію або
    // з'являється/зникає з фільтра. Інакше ми б перебудовували весь HUD
    // на кожну витрачену зарядку.

    // Зміна в actions структурна, тільки якщо дію додали/видалили або
    // змінили тип активації. Витрата зарядки дає
    // {actions: {id: {uses: {value}}}} — це ядро малює саме
    const isStructuralActionChange = (actions) =>
        Object.entries(actions).some(([id, a]) =>
            id.startsWith("-=") ||
            (a && typeof a === "object" && "activation" in a));

    const refreshHud = foundry.utils.debounce(() => {
        if (ui.ARGON?.rendered) ui.ARGON.refresh();
    }, 100);

    Hooks.on("updateItem", (item, changes) => {
        if (item.parent !== ui.ARGON?._actor) return;
        const s = changes?.system;
        if (!s) return;
        // containerId — зброя в/з рюкзака, objectType — зміна групи,
        // level/degree — інша категорія акордеона, prepared/spellBook —
        // закляття з'являється/зникає з Cast Spell
        const structural = ["containerId", "objectType", "level", "degree", "prepared", "spellBook"].some(f => f in s)
            || (!!s.actions && isStructuralActionChange(s.actions));
        if (structural) refreshHud();
    });

    // Ліміт підготовки впливає на фільтр заклять (див. getSpellVisibilityFilter)
    Hooks.on("updateActor", (actor, changes) => {
        if (actor !== ui.ARGON?._actor) return;
        if ("maxPrepared" in (changes?.system?.spellResources ?? {})) refreshHud();
    });

    Hooks.on("argonInit", (CoreHUD) => {
        if (game.system.id !== "a5e") return;

        const ARGON = CoreHUD.ARGON;

        const actionTypes = {
            action:   ["action", "", null],
            bonus:    ["bonusAction"],
            reaction: ["reaction"],
            free:     ["none", "special"],
        };

        // A5E: зброя — це item.type === "object" з objectType === "weapon"
        // Для HUD показуємо тільки consumable з об'єктів (зілля, розхідники)
        // equippedState: 0=NOT_CARRIED, 1=CARRIED, 2=EQUIPPED
        // Показуємо зброю якщо вона не лежить в контейнері (не в рюкзаку)
        const itemGroups = [
            { type: "weapon",   filter: i => i.type === "object" && i.system.objectType === "weapon"
                                           && !i.system.containerId },
            { type: "spell",    filter: i => i.type === "spell" },
            { type: "feature",  filter: i => i.type === "feature" && Object.keys(i.system.actions ?? {}).length > 0 },
            { type: "object",   filter: i => i.type === "object" && i.system.objectType === "consumable"
                                           && !i.system.containerId },
            { type: "maneuver", filter: i => i.type === "maneuver" && Object.keys(i.system.actions ?? {}).length > 0 },
        ];

        // ── Tooltip ───────────────────────────────────────────────────────────
        async function getTooltipDetails(item) {
            if (!item?.system) return {};
            const title    = item.name;
            // Опис в a5e — рядок. Невпізнаний предмет показуємо гравцям так само,
            // як лист: лише з описом для невпізнаних
            const hidden   = !!item.system.unidentified && !game.user.isGM;
            const source   = hidden ? item.system.unidentifiedDescription : item.system.description;
            const raw      = (typeof source === "string" ? source : source?.value) ?? "";
            const details  = [];
            const props    = [];
            let subtitle   = "";

            // A5E зберігає range/target/damage всередині system.actions[id]
            const firstAction = Object.values(item.system.actions ?? {})[0];
            const firstRange  = firstAction ? Object.values(firstAction.ranges ?? {})[0] : null;
            if (firstRange?.range != null && firstRange.range !== "")
                details.push({ label: "enhancedcombathud-a5e.tooltip.range.name",
                               value: localizeConfig("rangeDescriptors", firstRange.range) });
            if (firstAction?.target?.type)
                details.push({ label: "enhancedcombathud-a5e.tooltip.target.name",
                               value: localizeConfig("targetTypes", firstAction.target.type) });

            switch (item.type) {
                case "object":
                    // Зброя в A5E — це object з objectType === "weapon"
                    subtitle = localizeConfig("objectTypes", item.system.objectType);
                    break;
                case "spell": {
                    subtitle = `Level ${item.system.level ?? 0}`;
                    const school = item.system.schools?.primary;
                    if (school) props.push(CONFIG.A5E?.spellSchools?.primary?.[school] ?? school);
                    break;
                }
                case "maneuver":
                    subtitle = `Degree ${item.system.degree ?? 1}`;
                    if (item.system.exertionCost)
                        details.push({ label: "enhancedcombathud-a5e.tooltip.exertion.name",
                                       value: item.system.exertionCost });
                    break;
                case "feature":
                    subtitle = localizeConfig("featureTypes", item.system.featureType);
                    break;
            }

            // Rolls (damage) живуть у actions[id].rolls[id]
            if (firstAction?.rolls) {
                const rollParts = Object.values(firstAction.rolls)
                    .filter(r => r.type === "damage" || r.damageType)
                    .map(r => `${r.formula ?? ""} ${getDamageTypeIcon(r.damageType ?? "")}`)
                    .join(" + ");
                if (rollParts.trim())
                    details.push({ label: "enhancedcombathud-a5e.tooltip.damage.name", value: rollParts });
            }

            // v13+ шлях; globalThis щоб не отримати ReferenceError, якщо
            // глобальний TextEditor приберуть остаточно
            const TE = foundry.applications?.ux?.TextEditor?.implementation
                    ?? globalThis.TextEditor;
            const description = raw ? await TE.enrichHTML(raw, { relativeTo: item }) : "";
            return { title, description, subtitle, details,
                     properties: props.map(p => ({ label: p, secondary: true })),
                     propertiesLabel: "enhancedcombathud-a5e.tooltip.properties.name" };
        }

        // ── Tooltip ───────────────────────────────────────────────────────────
        // Довгий опис ядро збирається гортати коліщатком, але сам елемент для
        // цього ніде не задає, тож усе нижче межі висоти прочитати неможливо
        class A5eTooltip extends ARGON.CORE.Tooltip {
            async render(...args) {
                const element = await super.render(...args);
                const text = this.element.querySelector(".ech-tooltip-description");
                this._scrollableElement = text;
                text?.classList.toggle("a5e-scrollable", text.scrollHeight > text.clientHeight + 1);
                return element;
            }
        }
        CoreHUD.defineTooltip(A5eTooltip);

        // ── Effect icons ──────────────────────────────────────────────────────
        // Рівень багаторівневого стану (втома, розлад…) для його власного ефекту
        function getEffectLevel(actor, effect) {
            const id = Array.from(effect?.statuses ?? []).find(s =>
                (s in (CONFIG.A5E?.multiLevelConditionsMaxLevel ?? {}))
                && CONFIG.statusEffects.find(c => c.id === s)?._id === effect.id);
            const value = actor?.system.attributes?.[id];
            return value > 0 ? { id, value } : null;
        }

        class A5eEffect extends ARGON.PORTRAIT.Effect {
            constructor(effect) {
                super(effect);
                // Раніше за обробник ядра: воно видаляє ефект цілком, а число
                // рівня в system.attributes лишилося б. Знімаємо один рівень
                this.element.addEventListener("contextmenu", (event) => {
                    if (!this.effect.level) return;
                    event.preventDefault();
                    event.stopImmediatePropagation();
                    this.actor.toggleStatusEffect(this.effect.level.id, { active: false });
                }, { capture: true });
            }
            get label() {
                const { name, level } = this.effect;
                return level ? `${name} (${level.value})` : name;
            }
            async _renderInner() {
                await super._renderInner();
                if (this.effect.level) this.element.dataset.level = this.effect.level.value;
            }
            // Як у панелі ефектів a5e: клік додає рівень
            async _onLeftClick() {
                if (this.effect.level)
                    await this.actor.toggleStatusEffect(this.effect.level.id, { active: true });
            }
        }

        // ── Portrait ──────────────────────────────────────────────────────────
        class A5ePortraitPanel extends ARGON.PORTRAIT.PortraitPanel {
            get description() {
                const { type, system } = this.actor;
                if (type === "npc") {
                    const cr = system.details?.cr ?? 0;
                    const crStr = (cr >= 1 || cr <= 0) ? cr : `1/${1 / cr}`;
                    const types = Array.from(system.details?.creatureTypes ?? [])
                        .map(t => localizeConfig("creatureTypes", t)).join(", ");
                    return `CR ${crStr} ${types}`;
                }
                if (type === "character") {
                    // Спадок — предмет типу heritage, details.heritage лишився порожнім
                    const level    = this.actor.levels?.character ?? system.details?.level ?? 0;
                    const heritage = this.actor.heritage?.name ?? system.details?.heritage ?? "";
                    return `Level ${level} ${heritage}`;
                }
                return "";
            }

            get effectClass() { return A5eEffect; }
            // Ядро бере actor.temporaryEffects, а у Foundry v14 туди входять лише
            // ефекти з тривалістю. Стани a5e її не мають (крім концентрації від
            // закляття), тож іконок не було. Беремо також усе, що є станом або
            // що Foundry показує на токені
            async getEffects() {
                const SHOW = CONST.ACTIVE_EFFECT_SHOW_ICON; // немає до v14
                const shown = Array.from(this.actor.allApplicableEffects()).filter(e => {
                    if (!e.active || (SHOW && e.showIcon === SHOW.NEVER)) return false;
                    return e.isTemporary || e.statuses.size > 0 || e.system?.effectType === "onUse"
                        || (!!SHOW && e.showIcon === SHOW.ALWAYS);
                });
                return shown
                    .sort((a, b) => a.name.localeCompare(b.name, game.i18n.lang))
                    .map(e => ({ img: e.img, name: e.name, uuid: e.uuid, tooltip: e.description ?? "",
                                 level: getEffectLevel(this.actor, e) }));
            }

            get isDead()     { return this.isDying && this.actor.type !== "character"; }
            get isDying()    { return (this.actor.system.attributes?.hp?.value ?? 1) <= 0; }
            get successes()  { return this.actor.system.attributes?.death?.success ?? 0; }
            get failures()   { return this.actor.system.attributes?.death?.failure ?? 0; }

            async _onDeathSave(event) {
                this.actor.rollDeathSavingThrow?.({ event });
            }

            async getStatBlocks() {
                const hp    = this.actor.system.attributes?.hp ?? {};
                const ac    = this.actor.system.attributes?.ac?.value ?? 10;
                const hpVal = (hp.value ?? 0) + (hp.temp ?? 0);
                const hpMax = (hp.max   ?? 0) + (hp.tempmax ?? 0);
                const hpColor = hp.temp ? "#6698f3" : "rgb(0 255 170)";
                return [
                    [
                        { text: `${hpVal}`, color: hpColor },
                        { text: "/" },
                        { text: `${hpMax}` },
                        { text: "HP" },
                    ],
                    [
                        { text: "AC" },
                        { text: `${ac}`, color: "var(--ech-movement-baseMovement-background)" },
                    ],
                ];
            }
        }

        // ── Drawer ────────────────────────────────────────────────────────────
        class A5eDrawerButton extends ARGON.DRAWER.DrawerButton {
            constructor(buttons, item, type) { super(buttons); this.item = item; this.type = type; }
            get hasTooltip() { return false; }
        }

        class A5eDrawerPanel extends ARGON.DRAWER.DrawerPanel {
            get title() {
                return `${game.i18n.localize("enhancedcombathud-a5e.hud.saves.name")} / ${game.i18n.localize("enhancedcombathud-a5e.hud.skills.name")}`;
            }

            // ── Вкладка станів (Argon 6+) ──
            // Багаторівневі стани (втома, розлад, сп'яніння, скверна) a5e тримає
            // числом у system.attributes: клік додає рівень, правий клік знімає
            getConditionLevel(status) {
                const max   = CONFIG.A5E?.multiLevelConditionsMaxLevel?.[status.id];
                const value = this.actor.system.attributes?.[status.id];
                if (!Number.isFinite(max) || !Number.isFinite(value)) return null;
                return { value, max };
            }
            // active передаємо завжди: в a5e toggleStatusEffect(id) без нього
            // означає "увімкнути", тож зняти стан з панелі було б неможливо
            async changeCondition(status, delta) {
                if (this.getConditionLevel(status))
                    return this.actor.toggleStatusEffect(status.id, { active: delta > 0 });
                if (delta > 0)
                    return this.actor.toggleStatusEffect(status.id, { active: !this.actor.statuses.has(status.id) });
            }

            // Ядро в refresh() оновлює лише вкладку станів, а перевірки, рятівні
            // й навички лишаються старими до перевідкриття HUD. Перемальовуємо
            // шухляду, тільки якщо самі числа змінились
            get _bonusKey() {
                const { abilities = {}, skills = {} } = this.actor?.system ?? {};
                return JSON.stringify([
                    Object.values(abilities).map(a => [a.check?.deterministicBonus, a.save?.deterministicBonus]),
                    Object.values(skills).map(s => [s.deterministicBonus, s.proficient, s.ability]),
                ]);
            }
            refresh() {
                if (!this.actor || !this.element.isConnected) return;
                if (this._renderedBonusKey !== this._bonusKey) return this.render();
                super.refresh?.();
            }

            get categories() {
                const abilities = this.actor.system.abilities ?? {};
                const skills    = this.actor.system.skills    ?? {};
                this._renderedBonusKey = this._bonusKey;

                const abilityButtons = Object.entries(abilities).map(([key, data]) => {
                    const label = CONFIG.A5E?.abilities?.[key] ?? key.toUpperCase();
                    const mod   = data.check?.deterministicBonus ?? data.check?.mod ?? data.mod ?? 0;
                    const save  = data.save?.deterministicBonus ?? data.save?.mod ?? mod;
                    return new A5eDrawerButton([
                        { label, onClick: (ev) => this.actor.rollAbilityCheck?.(key, { event: ev }) },
                        { label: addSign(mod),  onClick: (ev) => this.actor.rollAbilityCheck?.(key, { event: ev }) },
                        { label: addSign(save), onClick: (ev) => this.actor.rollSavingThrow?.(key,  { event: ev }) },
                    ], key, "ability");
                });

                const skillButtons = Object.entries(skills).map(([key, data]) => {
                    // CONFIG.A5E.skills[key] — локалізований рядок, не об'єкт з .label
                    const label = localizeConfig("skills", key)
                        || key.replace(/([A-Z])/g, " $1").replace(/^./, s => s.toUpperCase());
                    const prof  = Number(data.proficient ?? 0); // легасі-дані можуть мати boolean
                    // Поля total у навичок немає. Як і лист a5e: бонус навички
                    // (майстерність + бонуси) плюс модифікатор її характеристики
                    const total = (data.deterministicBonus ?? data.mod ?? 0)
                                + (abilities[data.ability]?.check?.mod ?? 0);
                    return new A5eDrawerButton([
                        { label: getProficiencyIcon(prof) + label,
                          onClick: (ev) => this.actor.rollSkillCheck?.(key, { event: ev }) },
                        { label: addSign(total), style: "display:flex;justify-content:flex-end" },
                    ], key, "skill");
                });

                return [
                    { gridCols: "5fr 2fr 2fr",
                      captions: [{ label: "Ability", align: "left" }, { label: "Check", align: "center" }, { label: "Save", align: "center" }],
                      align: ["left", "center", "center"], buttons: abilityButtons },
                    { gridCols: "7fr 2fr",
                      captions: [{ label: "Skills", align: "left" }, { label: "" }],
                      buttons: skillButtons },
                ];
            }
        }

        // ── Item Button ───────────────────────────────────────────────────────
        class A5eItemButton extends ARGON.MAIN.BUTTONS.ItemButton {
            // Решту опцій віддаємо ядру: закріплені слоти Argon 6 створюють нашу
            // кнопку з inActionPanel: true
            constructor({ activations = null, ...options }) {
                super(options);
                this._activations = activations;
            }
            get hasTooltip() { return true; }
            get _firstAction() {
                return Object.values(this.item?.system?.actions ?? {})[0] ?? null;
            }
            get ranges()  {
                // A5E: дистанції живуть у actions[id].ranges[id].range (фути або дескриптор)
                const feet = Object.values(this._firstAction?.ranges ?? {})
                    .map(r => rangeToFeet(r?.range))
                    .filter(v => v != null)
                    .sort((a, b) => a - b);
                if (!feet.length) return { normal: null, long: null };
                return { normal: feet[0], long: feet.length > 1 ? feet[feet.length - 1] : null };
            }
            get targets() {
                // Без токена на сцені вибір цілей ядра падає, і клік не робить нічого
                if (!this.token?.document) return null;
                // A5E target.type: self | creature | object | creatureObject | other
                const t = this._firstAction?.target;
                if (!t) return null;
                if (["creature", "object", "creatureObject"].includes(t.type)) return t.quantity ?? 1;
                return null;
            }
            get quantity() {
                if (!this.item) return null;
                // uses.value в A5E — це ЗАЛИШОК використань (система віднімає при витраті)
                const uses = this.item.system.uses;
                if (uses?.max) return uses.value ?? 0;
                const actionUses = this._firstAction?.uses;
                if (actionUses?.max) return actionUses.value ?? 0;
                if (this.item.system.quantity != null) return this.item.system.quantity;
                return null;
            }
            async getTooltipData() { return await getTooltipDetails(this.item); }

            async activateListeners(html) {
                await super.activateListeners(html);
                // Клас типу предмета — для кольорового кодування кнопок (див. a5e.css)
                const t = this.item?.type === "object"
                    ? (this.item.system?.objectType === "weapon" ? "weapon" : "object")
                    : this.item?.type;
                if (t) this.element.classList.add(`a5e-item-${t}`);
                // Крапка на підготованих закляттях (див. a5e.css)
                if (this.item?.type === "spell") {
                    const p = Number(this.item.system?.prepared ?? 0);
                    this.element.classList.toggle("a5e-prepared", p === 1);
                    this.element.classList.toggle("a5e-always-prepared", p === 2);
                }
            }

            async _onLeftClick(event) {
                ui.ARGON.interceptNextDialog(event.currentTarget);
                const allActions = Object.entries(this.item.system.actions ?? {});
                let actionId;
                if (allActions.length === 1) {
                    // Single action — always activate directly, skip selection dialog
                    actionId = allActions[0][0];
                } else if (allActions.length > 1 && this._activations) {
                    // Multiple actions — find the one matching this panel's activation type
                    const matching = allActions.filter(([, a]) => this._activations.includes(a?.activation?.type ?? null));
                    if (matching.length === 1) actionId = matching[0][0];
                }
                // Дію списує хук a5e.itemActivate (нижче): activate() не чекає на
                // діалог, тож тут ще невідомо, чи гравець його не скасує
                await this.item.activate?.(actionId);
            }
            async _onRightClick(_event) { this.item?.sheet?.render(true); }

            static consumeActionEconomy(item, actType = null) {
                const act = actType ?? getActivationType(item);
                if (!act) return;
                const p = ui.ARGON?.components?.main ?? [];
                if (actionTypes.action.includes(act)   && p[0]) { p[0].isActionUsed = true; p[0].updateActionUse(); }
                else if (actionTypes.bonus.includes(act)    && p[1]) { p[1].isActionUsed = true; p[1].updateActionUse(); }
                else if (actionTypes.reaction.includes(act) && p[2]) { p[2].isActionUsed = true; p[2].updateActionUse(); }
                else if (actionTypes.free.includes(act)     && p[3]) { p[3].isActionUsed = true; p[3].updateActionUse(); }
            }
        }

        // Летить лише після підтвердження діалогу. actionId немає, коли предмет
        // просто показали в чаті, — тоді дія не витрачається
        Hooks.on("a5e.itemActivate", (item, { actionId, action } = {}) => {
            if (!actionId || !ui.ARGON?._actor || item.parent !== ui.ARGON._actor) return;
            A5eItemButton.consumeActionEconomy(item, action?.activation?.type);
        });

        // ── Button Panel Button ───────────────────────────────────────────────
        class A5eButtonPanelButton extends ARGON.MAIN.BUTTONS.ButtonPanelButton {
            constructor({ type, items, color, actionType = null, activations = null }) {
                super(); this.type = type; this.items = items; this.color = color; this.actionType = actionType; this._activations = activations;
            }
            get hasContents()  { return this.items.length > 0; }
            get colorScheme()  { return this.color; }
            get id()           { return `${this.type}-${this.color}`; }
            get label() {
                const base = {
                    weapon:   "enhancedcombathud-a5e.hud.useWeapon.name",
                    spell:    "enhancedcombathud-a5e.hud.castSpell.name",
                    feature:  "enhancedcombathud-a5e.hud.useFeature.name",
                    object:   "enhancedcombathud-a5e.hud.useItem.name",
                    maneuver: "enhancedcombathud-a5e.hud.useManeuver.name",
                }[this.type];
                // Для feature/object додаємо тип дії в дужках щоб уникнути дублікатів
                if (this.actionType && ["weapon", "feature", "object"].includes(this.type)) {
                    const suffix = {
                        action:      "(Action)",
                        bonusAction: "(Bonus)",
                        reaction:    "(Reaction)",
                        free:        "(Free)",
                    }[this.actionType];
                    if (suffix) {
                        // Повертаємо i18n ключ з суфіксом через кастомний геттер
                        const baseLabel = game.i18n.localize(base);
                        return `${baseLabel} ${suffix}`;
                    }
                }
                return base;
            }
            get icon() {
                return { weapon:  "modules/enhancedcombathud/icons/crossed-swords.webp",
                         spell:   "modules/enhancedcombathud/icons/spell-book.webp",
                         feature: "modules/enhancedcombathud/icons/mighty-force.webp",
                         object:  "modules/enhancedcombathud/icons/drink-me.webp",
                         // не mighty-force: у компактному стилі підписів немає, і
                         // маневри не відрізнити від умінь
                         maneuver:"modules/enhancedcombathud/icons/shield-bash.webp" }[this.type];
            }

            async activateListeners(html) {
                await super.activateListeners(html);
                // Клас типу — кольорове кодування кнопок-категорій (див. a5e.css)
                this.element.classList.add(`a5e-item-${this.type}`);
            }

            async _getPanel() {
                const AccPanel = ARGON.MAIN.BUTTON_PANELS.ACCORDION.AccordionPanel;
                const AccCat   = ARGON.MAIN.BUTTON_PANELS.ACCORDION.AccordionPanelCategory;
                const BtnPanel = ARGON.MAIN.BUTTON_PANELS.ButtonPanel;

                const mkBtn = (i) => new A5eItemButton({ item: i, activations: this._activations });

                if (this.type === "spell") {
                    try {
                        const byName   = (a, b) => a.name.localeCompare(b.name, game.i18n.lang);
                        const cantrips = this.items.filter(i => Number(i.system?.level ?? 0) === 0).sort(byName);
                        const byLevel  = {};
                        for (const i of this.items) {
                            const lvl = Number(i.system?.level ?? 0);
                            if (lvl === 0) continue;
                            (byLevel[lvl] ??= []).push(i);
                        }
                        Object.values(byLevel).forEach(arr => arr.sort(byName));
                        const cats = [];
                        if (cantrips.length)
                            cats.push(new AccCat({ label: game.i18n.localize("enhancedcombathud-a5e.hud.spells.cantrip"),
                                                   buttons: cantrips.map(mkBtn),
                                                   uses: { max: Infinity, value: Infinity } }));
                        for (const [lvl, items] of Object.entries(byLevel).sort((a,b) => +a[0]-+b[0])) {
                            const level = lvl;
                            cats.push(new AccCat({ label: `${game.i18n.localize("enhancedcombathud-a5e.hud.spells.level")} ${lvl}`,
                                                   buttons: items.map(mkBtn),
                                                   uses: () => {
                                                       const s = this.actor.system.spellResources?.slots?.[level] ?? { current: 0, max: 0 };
                                                       return { value: s.current, max: s.max };
                                                   } }));
                        }
                        return new AccPanel({ id: this.id, accordionPanelCategories: cats });
                    } catch(_err) {
                        return new BtnPanel({ id: this.id, buttons: this.items.map(mkBtn) });
                    }
                }

                if (this.type === "maneuver") {
                    const byDeg = {};
                    for (const i of this.items) (byDeg[i.system?.degree ?? 0] ??= []).push(i);
                    const degrees = Object.keys(byDeg).map(Number);
                    const allZero = degrees.every(d => d === 0);
                    if (allZero || degrees.length === 1) {
                        return new BtnPanel({ id: this.id, buttons: this.items.map(mkBtn) });
                    }
                    const cats = Object.entries(byDeg).sort((a,b) => +a[0]-+b[0])
                        .map(([d, items]) => new AccCat({
                            label: `${game.i18n.localize("enhancedcombathud-a5e.hud.maneuver.degree")} ${d}`,
                            buttons: items.map(mkBtn),
                            uses: () => {
                                const ex = this.actor.system.attributes?.exertion ?? { current: 0, max: 0 };
                                return { value: ex.current, max: ex.max };
                            } }));
                    return new AccPanel({ id: this.id, accordionPanelCategories: cats });
                }

                return new BtnPanel({ id: this.id, buttons: this.items.map(mkBtn) });
            }
        }

        // ── Action Panels ─────────────────────────────────────────────────────
        // Типи дій що мають ВЛАСНУ панель (bonus/reaction) — все решта йде в action panel
        const NON_ACTION_PANEL_ACTS = new Set(["bonusAction", "reaction"]);

        // Action panel — catch-all: показуємо все крім bonusAction/reaction
        // Інші панелі — тільки свій тип
        function matchesPanelActivation(item, activations) {
            const act = getActivationType(item);
            if (activations === actionTypes.action) return !NON_ACTION_PANEL_ACTS.has(act);
            return activations.includes(act);
        }

        function buildButtons(actor, activations, color, _weaponSet = null, panelType = null) {
            const buttons = [];
            const spellVisible = getSpellVisibilityFilter(actor);
            for (const { type, filter } of itemGroups) {
                const items = actor.items.filter(i => {
                    if (!filter(i)) return false;
                    if (type === "spell" && !spellVisible(i)) return false;
                    // Усі закляття доступні з Action-панелі: інакше Shield (reaction) чи
                    // Misty Step (bonus) "зникають" з Cast Spell. Клік однаково списує
                    // правильний тип дії через consumeActionEconomy
                    if (type === "spell" && activations === actionTypes.action) return true;
                    // Для consumable: вимагаємо явний тип дії (не null/empty) щоб не показувати їжу/раціони
                    if (type === "object") {
                        const act = getActivationType(i);
                        if (!act) return false;
                        if (activations === actionTypes.action) return !NON_ACTION_PANEL_ACTS.has(act);
                        return activations.includes(act);
                    }
                    return matchesPanelActivation(i, activations);
                });
                if (!items.length) continue;
                const btn = new A5eButtonPanelButton({ type, items, color, actionType: panelType, activations });
                if (btn.hasContents) buttons.push(btn);
            }
            return buttons;
        }

        class A5eActionPanel extends ARGON.MAIN.ActionPanel {
            get label()          { return "enhancedcombathud-a5e.hud.action.name"; }
            get maxActions()     { return this.actor?.inCombat ? 1 : null; }
            get currentActions() { return this.isActionUsed ? 0 : 1; }
            _onNewRound()        { this.isActionUsed = false; this.updateActionUse(); }
            async _getButtons()  { return buildButtons(this.actor, actionTypes.action, 0, true, "action"); }
        }

        class A5eBonusPanel extends ARGON.MAIN.ActionPanel {
            get label()          { return "enhancedcombathud-a5e.hud.bonusAction.name"; }
            get maxActions()     { return this.actor?.inCombat ? 1 : null; }
            get currentActions() { return this.isActionUsed ? 0 : 1; }
            _onNewRound()        { this.isActionUsed = false; this.updateActionUse(); }
            async _getButtons()  { return buildButtons(this.actor, actionTypes.bonus, 1, false, "bonus"); }
        }

        class A5eReactionPanel extends ARGON.MAIN.ActionPanel {
            get label()          { return "enhancedcombathud-a5e.hud.reaction.name"; }
            get maxActions()     { return this.actor?.inCombat ? 1 : null; }
            get currentActions() { return this.isActionUsed ? 0 : 1; }
            _onNewRound()        { this.isActionUsed = false; this.updateActionUse(); }
            async _getButtons()  { return buildButtons(this.actor, actionTypes.reaction, 3, null, "reaction"); }
        }

        class A5eFreePanel extends ARGON.MAIN.ActionPanel {
            get label()          { return "enhancedcombathud-a5e.hud.freeAction.name"; }
            get maxActions()     { return null; }
            get currentActions() { return null; }
            async _getButtons()  { return buildButtons(this.actor, actionTypes.free, 2, null, "free"); }
        }

        // ── Movement Hud ──────────────────────────────────────────────────────
        class A5eMovementHud extends ARGON.MovementHud {
            // Шкала руху — лише в бою (поза боєм на цьому місці кнопки
            // відпочинку). !!this.token страхує ядро: воно читає
            // this.token.document.movementHistory без перевірки на null
            get visible() { return !!this.token && (game.combat?.started ?? false); }

            get movementMax() {
                if (!this.actor) return 0;
                const mv = this.actor.system.attributes?.movement ?? {};

                // Читаємо одну швидкість: число (легасі) або {distance, unit}
                const readSpeed = (m) => {
                    if (typeof m === "number") return m;
                    if (m && typeof m === "object") return m.distance ?? m.value ?? 0;
                    return 0;
                };

                // Швидкість поточного способу руху токена. Лазіння й плавання — не
                // менше за пішу, як у лінійці a5e; де окремої немає — піша
                const mode = this.token?.document?.movementAction ?? "walk";
                const walk = readSpeed(mv.walk);
                let speed  = readSpeed(mv[mode]);
                if (!speed || mode === "climb" || mode === "swim") speed = Math.max(speed, walk);
                // Пішої може не бути зовсім (літаючі/плаваючі істоти) — беремо
                // найбільшу з наявних, щоб не показати порожню шкалу
                if (!speed) {
                    speed = Math.max(0, ...Object.values(mv).map(readSpeed)
                                              .filter(Number.isFinite));
                }
                // У схемі a5e walk.distance має initial: 0, тож у персонажів,
                // яким швидкість не проставили (напр. створених ззовні),
                // тут нуль — ядро тоді малює нуль квадратиків і шкала пуста.
                // Показуємо стандартні 30 футів, щоб HUD лишався придатним
                if (!speed) speed = 30;

                return Math.max(1, Math.round(speed / feetPerSquare()));
            }
        }

        // ── Button Hud (rest) ─────────────────────────────────────────────────
        // Поза боєм на місці шкали руху — кнопки відпочинку
        class A5eButtonHud extends ARGON.ButtonHud {
            get visible() { return !(game.combat?.started ?? false); }
            async _getButtons() {
                // A5E API: actor.triggerRest(options); непорожні options пропускають
                // діалог, тож довгому відпочинку даємо повний набір (longRestOptions)
                return [
                    { label: "enhancedcombathud-a5e.hud.longRest.name",
                      onClick: () => this.actor.triggerRest?.(longRestOptions()),
                      icon: "fas fa-bed" },
                    { label: "enhancedcombathud-a5e.hud.shortRest.name",
                      onClick: () => this.actor.triggerRest?.({ restType: "short" }),
                      icon: "fas fa-coffee" },
                ];
            }
        }

        // ── Реєстрація ────────────────────────────────────────────────────────
        CoreHUD.definePortraitPanel(A5ePortraitPanel);
        CoreHUD.defineDrawerPanel(A5eDrawerPanel);
        CoreHUD.defineMainPanels([A5eActionPanel, A5eBonusPanel, A5eReactionPanel, A5eFreePanel, ARGON.PREFAB.PassTurnPanel]);
        CoreHUD.defineMovementHud(A5eMovementHud);
        CoreHUD.defineButtonHud(A5eButtonHud);
        // Повністю прибираємо weapon sets
        class A5eEmptyWeaponSets extends ARGON.WeaponSets {
            get visible()          { return false; }
            get slots()            { return []; }
            async _getSets()       { return {}; }
            async getDefaultSets() { return {}; }
            // hidden обов'язковий: у компактному стилі порожній блок інакше
            // лишає зайвий відступ біля портрета
            async render()         { this.setVisibility(); }
        }
        CoreHUD.defineWeaponSets(A5eEmptyWeaponSets);
        CoreHUD.defineSupportedActorTypes(["character", "npc"]);

        console.log("Argon Combat HUD | A5E bridge loaded ✓");
    });
}
