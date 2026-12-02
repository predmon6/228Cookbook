import { test } from "node:test";
import assert from "node:assert/strict";
import {
  cleanIngredient,
  currentSeason,
  findRecipe,
  findTimerSeconds,
  flattenSteps,
  isoMinutes,
  parseRecipePage,
  safeUrl,
  splitLongStep,
} from "../lib/budgetbytes.js";

test("safeUrl only allows https budgetbytes", () => {
  assert.ok(safeUrl("https://www.budgetbytes.com/some-recipe/"));
  assert.equal(safeUrl("http://www.budgetbytes.com/x/"), null);
  assert.equal(safeUrl("https://evil.com/"), null);
  assert.equal(safeUrl("https://www.budgetbytes.com:8443/x/"), null);
  assert.equal(safeUrl("https://user@www.budgetbytes.com/x/"), null);
  assert.equal(safeUrl("not a url"), null);
});

test("cleanIngredient drops prices", () => {
  assert.equal(cleanIngredient("1 cup rice ($0.32)"), "1 cup rice");
  assert.equal(cleanIngredient("1 cup flour (150g, $0.17*)"), "1 cup flour (150g)");
  assert.equal(cleanIngredient("2 <b>cloves</b> garlic &amp; herbs"), "2 cloves garlic & herbs");
});

test("findRecipe digs through @graph", () => {
  const r = findRecipe({ "@graph": [{ "@type": "WebPage" }, { "@type": ["Recipe"], name: "Soup" }] });
  assert.equal(r.name, "Soup");
  assert.equal(findRecipe({ "@type": "Article" }), null);
});

test("flattenSteps keeps section names", () => {
  const steps = flattenSteps([
    { "@type": "HowToSection", name: "Sauce", itemListElement: [{ "@type": "HowToStep", text: "Whisk it (see notes)." }] },
    { "@type": "HowToStep", text: "Serve." },
  ]);
  assert.deepEqual(steps, [
    { text: "Whisk it.", section: "Sauce" },
    { text: "Serve.", section: null },
  ]);
});

test("splitLongStep packs sentences", () => {
  const long = "First do this thing carefully. ".repeat(12).trim();
  const parts = splitLongStep(long, 100);
  assert.ok(parts.length > 1);
  assert.ok(parts.every((p) => p.length <= 100));
  assert.equal(parts.join(" "), long);
});

test("findTimerSeconds reads durations", () => {
  assert.equal(findTimerSeconds("Simmer for 10-15 minutes."), 600);
  assert.equal(findTimerSeconds("Bake 1 hour."), 3600);
  assert.equal(findTimerSeconds("Cook 30 seconds until fragrant"), 30);
  assert.equal(findTimerSeconds("Add 2 cups water"), null);
  assert.equal(findTimerSeconds("Wait 2 seconds"), null);
});

test("isoMinutes", () => {
  assert.equal(isoMinutes("PT1H25M"), 85);
  assert.equal(isoMinutes("PT45M"), 45);
  assert.equal(isoMinutes("garbage"), null);
});

test("currentSeason", () => {
  assert.equal(currentSeason(10).name, "Fall");
  assert.equal(currentSeason(0).name, "Winter");
});

test("parseRecipePage reads JSON-LD", () => {
  const ld = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Recipe",
        name: "test pasta",
        recipeYield: ["4", "4 servings"],
        totalTime: "PT30M",
        image: ["https://www.budgetbytes.com/img.jpg"],
        recipeIngredient: ["8 oz pasta ($0.50)", "1 Tbsp olive oil ($0.10)"],
        recipeInstructions: [{ "@type": "HowToStep", text: "Boil the pasta for 8 minutes." }],
      },
    ],
  };
  const html = `<html><head><script type="application/ld+json">${JSON.stringify(ld)}</script></head>
    <body><h1 class="entry-title">Test Pasta</h1></body></html>`;
  const r = parseRecipePage(html, "https://www.budgetbytes.com/test-pasta/");
  assert.equal(r.title, "Test Pasta");
  assert.equal(r.servings, 4);
  assert.equal(r.totalMinutes, 30);
  assert.deepEqual(r.ingredients, ["8 oz pasta", "1 Tbsp olive oil"]);
  assert.deepEqual(r.steps, [{ text: "Boil the pasta for 8 minutes.", section: null, timer: 480 }]);
  assert.throws(() => parseRecipePage("<html></html>", "x"), /isn't a single recipe/);
});
