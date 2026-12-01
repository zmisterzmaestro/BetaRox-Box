const { test, expect } = require("@playwright/test");

test("limiter graph follows steady-state gain and timing controls persist", async ({ page, context }) => {
    for (const [url, module] of [
        ["https://code.jquery.com/jquery-3.4.1.min.js", "jquery/dist/jquery.min.js"],
        ["https://cdnjs.cloudflare.com/ajax/libs/select2/4.0.7/js/select2.min.js", "select2/dist/js/select2.min.js"],
        ["https://cdnjs.cloudflare.com/ajax/libs/select2/4.0.7/css/select2.min.css", "select2/dist/css/select2.min.css"],
    ]) {
        await context.route(url, route => route.fulfill({ path: require.resolve(module), headers: { "access-control-allow-origin": "*" } }));
    }
    await page.goto("http://127.0.0.1:4173/editor/");
    const open = () => page.locator("select").filter({ has: page.locator('option[value="limiterSettings"]') }).selectOption("limiterSettings");
    await open();
    const graph = page.getByRole("img", { name: "Steady-state limiter gain by input level" });
    const fill = graph.locator("path").first();
    const pointAtMaximumInput = async () => {
        const path = await fill.getAttribute("d");
        return Number(/L 200 ([\d.]+) L 200 52/.exec(path)?.[1]);
    };
    const set = (name, value) => page.getByTitle(name, { exact: true }).evaluate((input, value) => {
        input.value = value;
        input.dispatchEvent(new Event("input", { bubbles: true }));
    }, value);

    const expectedHeight = divisor => 52 - (51 / 5) / divisor;
    expect(await pointAtMaximumInput()).toBeCloseTo(expectedHeight(2 * 1.05 * 1.05), 2);
    const defaultPath = await fill.getAttribute("d");
    await set("limit rise", "8750");
    await set("limit decay", "25");
    await expect(fill).toHaveAttribute("d", defaultPath);

    await set("limiter threshold", "0.5");
    await expect(page.getByTitle("compressor threshold", { exact: true })).toHaveValue("0.5");
    expect(await pointAtMaximumInput()).toBeCloseTo(expectedHeight(3 * 1.05 * 1.05), 2);
    await set("compressor threshold", "0.75");
    await expect(page.getByTitle("limiter threshold", { exact: true })).toHaveValue("0.75");
    await page.getByRole("button", { name: "Okay", exact: true }).click();
    await expect(graph).toHaveCount(0);
    await page.reload();
    await open();
    await expect(page.getByTitle("limit rise", { exact: true })).toHaveValue("8750");
    await expect(page.getByTitle("limit decay", { exact: true })).toHaveValue("25");
});
