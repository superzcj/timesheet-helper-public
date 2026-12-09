const test = require("node:test");
const assert = require("node:assert/strict");
const core = require("./core.js");
const api = require("./api.js");
const runner = require("./runner.js");

test("手动输入的日期会排序、去重，并保留用户选择的周末", () => {
  const plan = core.buildPlan({ dateText: "2026-11-02，2026-10-17\n2026-10-17、2026-10-18", today: "2026-11-03" });
  assert.deepEqual(plan.map(item => [item.date, item.weekday, item.selected]), [
    ["2026-10-17", "六", true], ["2026-10-18", "日", true], ["2026-11-02", "一", true]
  ]);
});

test("已有其他项目或不足 8 小时的记录也跳过", () => {
  const plan = core.buildPlan({
    dateText: "2026-10-10,2026-10-11,2026-10-12", today: "2026-11-03",
    records: [{ ReportDateStr: "2026-10-12", ProjectNo: "OTHER", WorkHour: "4.00" }]
  });
  assert.equal(plan.find(item => item.date === "2026-10-10").selected, true);
  assert.equal(plan.find(item => item.date === "2026-10-11").selected, true);
  assert.equal(plan.find(item => item.date === "2026-10-12").selected, false);
});

test("必须输入有效日期，不能超出今天或一次选择过长跨度", () => {
  const settings = { today: "2026-11-03" };
  assert.throws(() => core.buildPlan({ ...settings, dateText: "" }), /至少输入/);
  assert.throws(() => core.buildPlan({ ...settings, dateText: "2026-02-30" }), /有效日期/);
  assert.throws(() => core.buildPlan({ ...settings, dateText: "2026-11-04" }), /今天/);
  assert.throws(() => core.buildPlan({ ...settings, dateText: "2024-01-01,2026-10-03" }), /跨度/);
  assert.equal(core.shanghaiToday(new Date("2026-11-02T16:01:00Z")), "2026-11-03");
});

test("统一配置按明确日期去重，未来日期只显示不填报", () => {
  const config = core.validateWorkdays({
    schemaVersion: 1, updatedAt: "2026-11-03",
    coverage: { start: "2026-10-01", end: "2026-11-30" },
    workdays: ["2026-11-04", "2026-11-02", "2026-11-02", "2026-11-03"]
  }, "2026-11-03");
  assert.deepEqual(config.dates, ["2026-11-02", "2026-11-03", "2026-11-04"]);
  assert.deepEqual(config.available, ["2026-11-02", "2026-11-03"]);
  assert.equal(config.futureCount, 1);
  assert.equal(config.duplicates, 1);
});

test("配置为空时不产生日期，配置错误会阻止使用", () => {
  const coverage = { start: "2026-01-01", end: "2026-12-31" };
  assert.deepEqual(core.validateWorkdays({ schemaVersion: 1, updatedAt: "", coverage, workdays: [] }, "2026-11-03").available, []);
  assert.throws(() => core.validateWorkdays({ schemaVersion: 2, updatedAt: "", workdays: [] }), /schemaVersion/);
  assert.throws(() => core.validateWorkdays({ schemaVersion: 1, updatedAt: "", coverage, workdays: ["2026-10-31"] }), /updatedAt/);
  assert.throws(() => core.validateWorkdays({ schemaVersion: 1, updatedAt: "2026-11-03", coverage, workdays: ["2026-02-30"] }), /有效日期/);
  assert.throws(() => core.validateWorkdays({ schemaVersion: 1, updatedAt: "2026-11-03", coverage, workdays: ["2024-01-01"] }), /超出/);
  assert.throws(() => core.validateWorkdays({ schemaVersion: 1, updatedAt: "2026-11-03", workdays: [] }), /覆盖范围/);
});

test("仓库中的工作日配置符合格式", () => {
  const config = require("./workdays.json");
  assert.doesNotThrow(() => core.validateWorkdays(config));
});

test("按月显示配置日期，个人休息不改变节假日安排", () => {
  const schedule = core.monthSchedule("2026-11", ["2026-11-02", "2026-11-03"],
    { "2026-11-02": false, "2026-11-07": true }, "2026-11-03", { start: "2026-11-01", end: "2026-11-30" });
  assert.equal(schedule.offset, 6);
  assert.equal(schedule.days.length, 30);
  assert.equal(schedule.days.find(day => day.date === "2026-11-02").working, false);
  assert.equal(schedule.days.find(day => day.date === "2026-11-03").working, true);
  assert.equal(schedule.days.find(day => day.date === "2026-11-07").working, true);
  assert.equal(schedule.days.find(day => day.date === "2026-11-07").covered, true);
  assert.equal(schedule.days.find(day => day.date === "2026-11-07").future, true);
  assert.equal(core.monthSchedule("2028-02", [], {}, "2028-03-01").days.length, 29);
  assert.throws(() => core.monthSchedule("2026-13"), /有效日期/);
});

test("覆盖范围内以明确排班为准，范围外按大小周跨年推算", () => {
  const schedule = core.monthSchedule("2026-10", ["2026-10-10", "2026-10-17", "2026-10-31"], {}, "2026-11-03", { start: "2026-10-01", end: "2026-11-30" });
  for (const date of ["2026-10-10", "2026-10-17", "2026-10-31"]) assert.equal(schedule.days.find(day => day.date === date).working, true);
  for (const date of ["2026-10-01", "2026-10-03", "2026-10-24"]) assert.equal(schedule.days.find(day => day.date === date).working, false);
  const coverage = { start: "2026-10-01", end: "2026-11-30" };
  for (const [month, expected] of [["2026-12", [12, 26]], ["2027-01", [9, 23]], ["2027-02", [6, 20]]]) {
    const { days } = core.monthSchedule(month, [], {}, "2027-02-28", coverage);
    assert.ok(days.every(day => day.estimated && !day.covered));
    assert.deepEqual(days.filter(day => day.working && day.weekday === "六").map(day => day.day), expected);
    assert.ok(days.filter(day => day.weekday === "日").every(day => !day.working));
  }
});

test("内置配置完整覆盖 12 月和 1 月的已确认班次", () => {
  const { updatedAt, coverage, workdays } = require("./workdays.json");
  assert.equal(updatedAt, "2026-12-09");
  assert.deepEqual(coverage, { start: "2026-10-01", end: "2027-01-31" });
  const cases = [
    ["2026-12", [1, 2, 3, 4, 7, 8, 9, 10, 11, 12, 14, 15, 16, 17, 18, 21, 22, 23, 24, 25, 26, 28, 29, 30, 31]],
    ["2027-01", [4, 5, 6, 7, 8, 9, 11, 12, 13, 14, 15, 18, 19, 20, 21, 22, 23, 25, 26, 27, 28, 29]]
  ];
  for (const [month, expected] of cases) {
    const { days } = core.monthSchedule(month, workdays, {}, "2027-01-31", coverage);
    assert.ok(days.every(day => day.covered && !day.estimated));
    assert.deepEqual(days.filter(day => day.working).map(day => day.day), expected);
  }
});

test("手动覆写优先，旧数据仅保留休息标记", () => {
  const { workdays, coverage } = require("./workdays.json");
  const legacy = { "2026-12-04": false, "2026-12-05": true };
  const read = overrides => core.monthSchedule("2026-12", workdays, overrides, "2026-12-09", coverage).days;
  const migrated = read(core.workdayOverrides(null, legacy));
  assert.equal(migrated[3].working, false);
  assert.equal(migrated[4].working, false);
  const adjusted = read(core.workdayOverrides({ ...legacy }, legacy));
  assert.equal(adjusted[3].working, false);
  assert.equal(adjusted[4].working, true);
  assert.equal(read(core.workdayOverrides({}, legacy))[3].working, true);
  const adjustedFeb = core.monthSchedule("2027-02", workdays,
    { "2027-02-06": false, "2027-02-13": true }, "2027-02-28", coverage).days;
  assert.equal(adjustedFeb[5].working, false);
  assert.equal(adjustedFeb[12].working, true);
});

test("无排班表时只预览手动点选的非未来日期，继续跳过已填记录", () => {
  const today = "2026-12-09";
  assert.ok(core.monthSchedule("2026-12", [], {}, today).days.every(day => !day.working && !day.estimated));
  const { days } = core.monthSchedule("2026-12", [],
    { "2026-12-05": true, "2026-12-06": true, "2026-12-10": true }, today);
  const dates = days.filter(day => day.working && !day.future).map(day => day.date);
  const plan = core.buildPlan({ dateText: dates.join("\n"), records: [{ ReportDateStr: "2026-12-05" }], today });
  assert.deepEqual(plan.filter(item => item.selected).map(item => item.date), ["2026-12-06"]);
});

test("排班热更新按顺序读取 Raw、镜像与本地配置", async t => {
  const bundled = require("./workdays.json");
  const rawUrl = "https://raw.githubusercontent.com/superzcj/timesheet-helper-public/main/workdays.json";
  const mirrorUrl = "https://cdn.jsdelivr.net/gh/superzcj/timesheet-helper-public@main/workdays.json";
  const bundleUrl = "chrome-extension://fixture/workdays.json";
  const newer = { ...bundled, updatedAt: "2026-12-11" };
  const sameDayFix = { ...newer, workdays: newer.workdays.slice(1) };
  const old = { ...bundled, updatedAt: "2026-12-08" };
  const badJson = { ok: true, json: async () => { throw new SyntaxError(); } };
  const empty = { ...bundled, workdays: [] };
  const cases = [
    { name: "Raw 成功，不请求镜像", raw: newer, expected: newer, remote: true, calls: [rawUrl] },
    { name: "Raw 失败后用镜像", mirror: newer, expected: newer, remote: true },
    { name: "接受有效的同日修正", raw: sameDayFix, cached: newer, expected: sameDayFix, remote: true, calls: [rawUrl] },
    { name: "拒绝早于缓存的 Raw 和镜像", raw: old, mirror: bundled, cached: newer, expected: newer },
    { name: "Raw 更老时继续尝试镜像", raw: old, mirror: newer, expected: newer, remote: true },
    { name: "无效远端保留可用缓存", raw: badJson, mirror: { schemaVersion: 0 }, cached: newer, expected: newer },
    { name: "两源失败时用比缓存新的内置排班", cached: old, expected: bundled },
    { name: "内置为空且没有可用缓存时返回无排班", bundled: empty, cached: { schemaVersion: 0 }, expected: null }
  ];
  for (const input of cases) await t.test(input.name, async () => {
    const calls = [];
    const requestOptions = [];
    const fetcher = async (url, options) => {
      requestOptions.push(options);
      if (url !== bundleUrl) calls.push(url);
      const value = url === bundleUrl ? (input.bundled ?? bundled) : url === rawUrl ? input.raw : input.mirror;
      if (!value) throw new Error("offline");
      return value.json ? value : jsonResponse(value);
    };
    const result = await core.loadWorkdays(fetcher, bundleUrl, () => input.cached);
    assert.deepEqual(result, { config: input.expected, remote: input.remote ?? false });
    assert.deepEqual(calls, input.calls ?? [rawUrl, mirrorUrl]);
    for (const options of requestOptions) {
      assert.equal(options.credentials, "omit");
      assert.equal(options.cache, "no-store");
      assert.ok(options.signal instanceof AbortSignal);
    }
  });
});

function row(id, userId = "me") {
  return { Id: id, UserId: userId, ReportDateStr: "2026-10-17", ProjectNo: "P", WorkHour: "8.00" };
}
function jsonResponse(data) { return { ok: true, json: async () => data }; }

test("历史接口读取全部分页并只保留当前用户", async () => {
  const data = Array.from({ length: 235 }, (_, i) => row(500 - i, i % 2 ? "other" : "me"));
  const calls = [];
  const fetcher = async address => {
    const url = new URL(address);
    const page = Number(url.searchParams.get("pageIndex"));
    calls.push(page);
    assert.equal(url.searchParams.get("startdate"), "2026-10-01");
    assert.equal(url.searchParams.get("enddate"), "2026-10-31");
    assert.equal(url.searchParams.get("status"), "");
    return jsonResponse({ total: data.length, rows: data.slice((page - 1) * 200, page * 200) });
  };
  const result = await api.readHistory({ fetcher, base: "http://example.test", start: "2026-10-01", end: "2026-10-31", userId: "me" });
  assert.equal(result.length, 118);
  assert.deepEqual(calls, [1, 2, 1]);
  assert.ok(result.every(item => item.UserId === "me"));
});

test("不完整、变动或格式不明的历史记录会中止", async () => {
  const args = { base: "http://example.test", start: "2026-10-01", end: "2026-10-31", userId: "me" };
  await assert.rejects(api.readHistory({ ...args, fetcher: async () => jsonResponse({ total: 2, rows: [row(1)] }) }), /不完整/);
  await assert.rejects(api.readHistory({ ...args, fetcher: async () => jsonResponse({ total: 1, rows: [{ ...row(1), ReportDateStr: "2026-09-30" }] }) }), /日期范围异常/);
  await assert.rejects(api.readHistory({ ...args, fetcher: async () => ({ ok: true, json: async () => { throw Error(); } }) }), /重新登录/);
  const data = Array.from({ length: 201 }, (_, i) => row(500 - i));
  let pageOneCalls = 0;
  const changing = async address => {
    const page = Number(new URL(address).searchParams.get("pageIndex"));
    if (page === 1) pageOneCalls++;
    const rows = data.slice((page - 1) * 200, page * 200);
    if (page === 1 && pageOneCalls === 2) rows[0] = row(999);
    return jsonResponse({ total: data.length, rows });
  };
  await assert.rejects(api.readHistory({ ...args, fetcher: changing }), /发生变化/);
});

function item(date) { return { date, selected: true, reported: [] }; }

test("提交前再次查重；提交后回查并确认项目和工时", async () => {
  const items = [item("2026-10-19"), item("2026-10-20")];
  const calls = [];
  const seen = new Map();
  const result = await runner.runQueue({
    items, projectName: "P", matches: api.matchingSubmission,
    getHistory: async date => {
      calls.push(`check:${date}`);
      if (date === "2026-10-19") return [row(1)];
      return seen.has(date) ? [row(2)] : [];
    },
    prepare: async date => date,
    send: async date => { calls.push(`submit:${date}`); seen.set(date, true); return { resultCode: 1 }; }
  });
  assert.deepEqual(result, { completed: 1, skipped: 1 });
  assert.deepEqual(calls, ["check:2026-10-19", "check:2026-10-20", "submit:2026-10-20", "check:2026-10-20"]);
  assert.equal(items[1].selected, false);
});

test("再次运行相同配置时，所有已填日期都跳过且不发送提交", async () => {
  const existing = [row(1), { ...row(2), ProjectNo: "OTHER", WorkHour: "4.00" }];
  let sends = 0;
  const result = await runner.runQueue({
    items: [item("2026-10-19"), item("2026-10-20")], projectName: "P", matches: api.matchingSubmission,
    getHistory: async date => date === "2026-10-19" ? [existing[0]] : [existing[1]],
    prepare: async () => ({}), send: async () => { sends++; return {}; }
  });
  assert.deepEqual(result, { completed: 0, skipped: 2 });
  assert.equal(sends, 0);
});

test("发送超时但回查成功时不重复发送", async () => {
  let checks = 0;
  let sends = 0;
  const result = await runner.runQueue({
    items: [item("2026-10-19")], projectName: "P", matches: api.matchingSubmission,
    getHistory: async () => ++checks === 1 ? [] : [row(1)],
    prepare: async () => ({}),
    send: async () => { sends++; throw new Error("timeout"); }
  });
  assert.equal(result.completed, 1);
  assert.equal(sends, 1);
});

test("提交结果不明时立即停止，不重试或处理后续日期", async () => {
  const items = [item("2026-10-19"), item("2026-10-20")];
  let checks = 0;
  let sends = 0;
  await assert.rejects(runner.runQueue({
    items, projectName: "P", matches: api.matchingSubmission,
    getHistory: async () => { if (++checks === 2) throw new Error("offline"); return []; },
    prepare: async () => ({}), send: async () => { sends++; return {}; }
  }), /回查失败，结果不明/);
  assert.equal(sends, 1);
  assert.equal(checks, 2);
});

test("服务器拒绝当前日期时保留已确认数量并停止", async () => {
  let sends = 0;
  let historyCalls = 0;
  const items = [item("2026-10-19"), item("2026-10-20"), item("2026-10-21")];
  await assert.rejects(runner.runQueue({
    items, projectName: "P", matches: api.matchingSubmission,
    getHistory: async () => ++historyCalls === 2 ? [row(1)] : [],
    prepare: async () => ({}), send: async () => ({ resultCode: ++sends === 1 ? 1 : -4 })
  }), error => error.completed === 1 && /本年度/.test(error.message));
  assert.equal(sends, 2);
});
