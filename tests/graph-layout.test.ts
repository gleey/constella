import assert from "node:assert/strict";
import cytoscape from "cytoscape";
import { graphFocusNodes, layoutChapterGraph } from "../src/lib/graph-layout";
import { parseDebutFromWikitext, parseInfoboxRelations } from "../src/lib/fandom";

const cy = cytoscape({ headless: true, elements: [
  ...["a", "b", "c", "isolated"].map((id, index) => ({ data: { id, label: id, isCharacter: true }, position: { x: index * 160, y: index % 2 * 160 } })),
  { data: { id: "ab", source: "a", target: "b" } },
], layout: { name: "preset" } });
layoutChapterGraph(cy, "a");
const before = { ...cy.getElementById("b").position() };
assert.equal(cy.nodes("[?isCharacter]").length, 4);
assert.ok(cy.getElementById("isolated").position().x > cy.getElementById("b").position().x + 150);
cy.add({ data: { id: "bc", source: "b", target: "c" } });
layoutChapterGraph(cy, "a");
assert.notDeepEqual(cy.getElementById("b").position(), before);
assert.deepEqual(cy.getElementById("a").position(), { x: 0, y: 0 });
assert.ok(cy.nodes("[?isCharacter]").every((node) => { const p = node.nodes().first().position(); return Number.isFinite(p.x) && Number.isFinite(p.y); }));
assert.deepEqual(
  graphFocusNodes(cy).map((node) => node.id()).sort(),
  ["a", "b", "c"],
);
assert.equal(graphFocusNodes(cy, true).length, 4);
cy.destroy();
assert.equal(parseDebutFromWikitext("{{Character\n|manhwa =\n[[Chapter 3]]\n|novel = Chapter 1\n}}"), 3);
assert.equal(parseDebutFromWikitext("|first appearance = [[Chapter_12|12]]\n|age=20"), 12);
assert.equal(parseDebutFromWikitext("|debut=Chapter 7\n|manga=Chapter 2"), 2);
assert.equal(parseDebutFromWikitext("|first_appearance=[[Ch.02: Headon|Vol.1 Chapter 2]]\n|first_episode=[[BALL|Episode 1]]"), 2);
assert.equal(parseDebutFromWikitext("|occupation=Hunter (as of Chapter 9)\n|novel=Chapter 1"), null);
assert.equal(parseDebutFromWikitext("|debut=\n*Chapter 106{{NV}}\n*Chapter 85{{WB}}\n*[[Episode 20]]{{AN}}\n|rank=S"), 85);
assert.equal(parseDebutFromWikitext("|debut=\nChapter 4\n}}\nChapter 1"), 4);
assert.deepEqual(
  parseInfoboxRelations("|family_member(s)=*[[Alice von Ataraxia]] (Wife)\n*[[Kang Yohan]] (Son)\n|age=27").map((r) => `${r.targetName}:${r.relationType}`),
  ["Alice von Ataraxia:Wife", "Kang Yohan:Son"],
);
console.log("graph-layout and debut extraction checks passed");
