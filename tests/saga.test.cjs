// Exécuter avec : node --test tests/saga.test.cjs
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "..", "background.js"), "utf8");
const context = vm.createContext({
  browser: { runtime: { onMessage: { addListener() {} } } },
  console,
});
vm.runInContext(source, context);
const filmSchema = { properties: {
  "Saga / Franchise": { type: "rich_text" },
  "N° dans la saga": { type: "number" },
} };
const toPlain = (value) => JSON.parse(JSON.stringify(value));

test("film : création avec saga et numéro valide", () => {
  const values = toPlain(context.buildFilmProperties({
    title: "Exemple", watched: false, saga: "Le Seigneur des anneaux", sagaNumber: "2",
  }, false, filmSchema));
  assert.deepEqual(values["Saga / Franchise"], {
    rich_text: [{ text: { content: "Le Seigneur des anneaux" } }],
  });
  assert.deepEqual(values["N° dans la saga"], { number: 2 });
});

test("film : champs facultatifs absents sur création", () => {
  const values = toPlain(context.buildFilmProperties({
    title: "Exemple", saga: "", sagaNumber: "",
  }, false, filmSchema));
  assert.equal(Object.hasOwn(values, "Saga / Franchise"), false);
  assert.equal(Object.hasOwn(values, "N° dans la saga"), false);
});

test("film : la modification manuelle peut effacer les deux valeurs", () => {
  const values = toPlain(context.buildFilmProperties({
    title: "Exemple", saga: "", sagaNumber: "",
  }, true, filmSchema));
  assert.deepEqual(values["Saga / Franchise"], { rich_text: [] });
  assert.deepEqual(values["N° dans la saga"], { number: null });
});

test("film : les types de propriétés incorrects sont ignorés", () => {
  const wrongSchema = { properties: { "Saga / Franchise": { type: "select" }, "N° dans la saga": { type: "rich_text" } } };
  const values = toPlain(context.buildFilmProperties({
    title: "Exemple", saga: "Saga", sagaNumber: "3",
  }, false, wrongSchema));
  assert.equal(Object.hasOwn(values, "Saga / Franchise"), false);
  assert.equal(Object.hasOwn(values, "N° dans la saga"), false);
});

test("film : numéro zéro, décimal ou non numérique refusés", () => {
  for (const sagaNumber of ["0", "-1", "2.5", "abc", "01", "9007199254740992"]) {
    assert.throws(() => context.buildFilmProperties({ title: "Exemple", sagaNumber }, false, filmSchema), /numéro|Numéro/i);
  }
});

test("film : récupération des valeurs déjà présentes dans Notion", () => {
  const existing = toPlain(context.pageToExisting({
    id: "p1",
    properties: {
      "Saga / Franchise": { rich_text: [{ plain_text: "Harry Potter" }] },
      "N° dans la saga": { number: 4 },
    },
  }, "film"));
  assert.equal(existing.saga, "Harry Potter");
  assert.equal(existing.sagaNumber, 4);
});

test("séries et resynchronisation : ne touchent pas aux sagas", () => {
  const fields = toPlain(context.buildSeriesProperties({ title: "Exemple", saga: "Saga", sagaNumber: "3" }, false, filmSchema));
  assert.equal(Object.hasOwn(fields, "Saga / Franchise"), false);
  assert.equal(Object.hasOwn(fields, "N° dans la saga"), false);
  const metadata = toPlain(context.metadataFields({
    mediaType: "film", title: "Exemple", saga: "Saga", sagaNumber: "3",
  }, filmSchema));
  assert.equal(Object.hasOwn(metadata, "Saga / Franchise"), false);
  assert.equal(Object.hasOwn(metadata, "N° dans la saga"), false);
});
