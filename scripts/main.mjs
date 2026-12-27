import { initConfig } from "./a5e.mjs";

export const MODULE_ID = "enhancedcombathud-a5e";

Hooks.on("setup", () => {
    game.settings.register(MODULE_ID, "drawerFontSize", {
        name: "Drawer Font Size",
        hint: "Font size of the Skills/Saves panel (10-22px)",
        scope: "client",
        config: true,
        type: Number,
        range: { min: 10, max: 22, step: 1 },
        default: 13,
        onChange: (val) => updateDrawerStyles(val),
    });

    initConfig();
});

// <style> живе в <head> постійно — досить застосувати один раз (+ onChange налаштування)
Hooks.once("ready",   () => applyStyles());
Hooks.on("argonInit", () => applyStyles());

function applyStyles() {
    updateDrawerStyles(game.settings.get(MODULE_ID, "drawerFontSize"));
}

export function updateDrawerStyles(fontSize) {
    let style = document.getElementById("a5e-hud-styles");
    if (!style) {
        style = document.createElement("style");
        style.id = "a5e-hud-styles";
        document.head.appendChild(style);
    }
    // Ядро Argon: портрет 375px, праворуч колонка 115px (шкала руху / кнопки
    // відпочинку, .hidden коли її немає). Панель рівно до правого краю цієї
    // колонки; шрифт на ширину не впливає, інакше панель лізе на панель дій.
    // ">" у :has — не прибирати: ядро додає панелі прямо в корінь HUD, а
    // пошук лише серед дітей не змушує браузер перевіряти селектор на кожне
    // перемальовування кнопок і квадратиків руху всередині HUD.
    // Компактний стиль Argon 6 (ech-style-fantasy) має власну ширину шухляди
    // й вкладки фіксованої висоти — там міняємо лише шрифт самих списків
    const classic = "body:not(.ech-style-fantasy)";
    const compact = "body.ech-style-fantasy";
    style.textContent = `
        ${classic} .ability-menu,
        ${classic} .ability-menu .collapsible-panel {
            width: 375px !important;
            min-width: 375px !important;
            font-size: ${fontSize}px !important;
        }
        ${classic} .extended-combat-hud:has(> .movement-hud:not(.hidden)) > .ability-menu,
        ${classic} .extended-combat-hud:has(> .movement-hud:not(.hidden)) > .ability-menu .collapsible-panel {
            width: 490px !important;
            min-width: 490px !important;
        }
        ${classic} .ability-menu *,
        ${compact} .ability-menu .collapsible-panel * {
            font-size: ${fontSize}px !important;
        }
    `;
}
