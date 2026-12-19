#!/usr/bin/env node

import {projectPath, projectRoot, sha256} from "../lib/paths.mjs";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";

import {parseArgs} from "node:util";
import {safeText, sensitive} from "../lib/text.mjs";

let root;

const errors = [];
const shaPattern = /^[a-f0-9]{64}$/;
const idPattern = /^[A-Za-z][A-Za-z0-9_-]*$/;
const forbiddenTimeKeys = new Set([
  "duration",
  "durationInFrames",
  "startFrame",
  "endFrame",
  "narration",
  "transition",
  "timing"
]);
const rootKeys = new Set([
  "schemaVersion",
  "format",
  "producer",
  "styleTokenVersion",
  "canvas",
  "assetsLock",
  "cards",
]);
const producerKeys = new Set(["skill", "version"]);
const canvasKeys = new Set(["width", "height"]);
const fileRefKeys = new Set(["file", "sha256"]);
const cardKeys = new Set([
  "id",
  "file",
  "fileSha256",
  "purpose",
  "elements",
  "connectors",
  "zOrder",
]);
const elementKeys = new Set([
  "id",
  "role",
  "kind",
  "bbox",
  "anchor",
  "text",
  "asset",
  "group",
  "sourceRef",
]);
const connectorKeys = new Set(["id", "from", "to", "path", "arrowhead"]);

function add(message) {
  errors.push(message);
}

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function rejectUnknownKeys(value, allowed, label) {
  if (!isObject(value)) return;
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) add(label + " contains unknown field: " + key);
  }
}

function scanForbidden(value, pointer = "#") {
  if (Array.isArray(value)) {
    value.forEach((item, index) => scanForbidden(item, pointer + "/" + index));
    return;
  }
  if (!isObject(value)) return;
  for (const [key, child] of Object.entries(value)) {
    if (forbiddenTimeKeys.has(key)) add(pointer + " contains forbidden time-domain key: " + key);
    scanForbidden(child, pointer + "/" + key);
  }
}

function validRelativeFile(value, label) {
  if (typeof value !== "string" || !value || path.isAbsolute(value)) {
    add(label + " must be a non-empty relative path");
    return false;
  }
  const parts = value.split(/[\\/]+/);
  if (parts.includes("..") || parts.includes(".")) {
    add(label + " must not contain dot segments");
    return false;
  }
  return true;
}

function validSha(value, label) {
  if (!shaPattern.test(value || "")) add(label + " must be a lowercase SHA-256");
}

function validFileRef(value, label) {
  if (!isObject(value)) {
    add(label + " must be a file reference");
    return false;
  }
  rejectUnknownKeys(value, fileRefKeys, label);
  validRelativeFile(value.file, label + "/file");
  validSha(value.sha256, label + "/sha256");
  return true;
}

function validPoint(value, label, width, height) {
  if (!Array.isArray(value) || value.length !== 2 || value.some((item) => !Number.isFinite(item))) {
    add(label + " must be [x, y]");
    return;
  }
  if (value[0] < 0 || value[0] > width || value[1] < 0 || value[1] > height) {
    add(label + " lies outside the canvas");
  }
}

function validBbox(value, label, width, height) {
  if (!Array.isArray(value) || value.length !== 4 || value.some((item) => !Number.isFinite(item))) {
    add(label + " must be [x, y, width, height]");
    return;
  }
  const [x, y, w, h] = value;
  if (x < 0 || y < 0 || w <= 0 || h <= 0 || x + w > width || y + h > height) {
    add(label + " must be positive and contained by the canvas");
  }
}

function source(base, file) {
  if (typeof file !== "string" || file.split("/").some(part => !part || part.startsWith("."))) throw Error();
  return projectPath(base, file);
}

function checkFile(root, record, label) {
  if (!record || !validRelativeFile(record.file, label + ".file")) return;
  try {
    const absolute = source(root, record.file);
    if (/\.env$/i.test(absolute) || fs.statSync(absolute).size > 32*1024*1024) throw Error();
    if (sha256(fs.readFileSync(absolute)) !== record.sha256) add(label + ".sha256 does not match.");
  } catch {
    add(label + ".file must be a regular project file without a symbolic link.");
  }
}

let spec;
try {
  const {values} = parseArgs({ options: {"project-root": {type:"string"}, source: {type:"string"}} });
  root = projectRoot(values["project-root"]);
  const specArg = safeText(values.source);
  if (!specArg.endsWith(".json")) throw Error();
  const specPath = source(root, specArg);
  if (fs.statSync(specPath).size > 1024*1024) throw Error();
  spec = JSON.parse(safeText(fs.readFileSync(specPath, "utf8")));
  safeText(JSON.stringify(spec));
  const sourceDir = path.dirname(specPath);
  if (path.basename(specPath) === "scene-spec.json" && path.basename(sourceDir) === "source") {
    root = projectRoot(path.dirname(sourceDir));
  }
} catch (error) {
  console.error("SCHEMA_INVALID");
  console.error("Expected --project-root DIR --source relative/scene.json");
  process.exit(1);
}

scanForbidden(spec);

if (!isObject(spec)) {
  add("# must be an object");
  spec = {};
}
rejectUnknownKeys(spec, rootKeys, "#");
if (spec.schemaVersion !== 1) add("#/schemaVersion must equal 1");
if (spec.format !== "scene-spec/v1") add("#/format must equal scene-spec/v1");
if (!isObject(spec.producer)) {
  add("#/producer must be an object");
} else {
  rejectUnknownKeys(spec.producer, producerKeys, "#/producer");
  if (!["write", "wechat-article", "wechat-photos"].includes(spec.producer.skill)) {
    add("#/producer/skill is unsupported");
  }
  if (typeof spec.producer.version !== "string" || !spec.producer.version) {
    add("#/producer/version must be non-empty");
  }
}
if (spec.styleTokenVersion !== 1) add("#/styleTokenVersion must equal 1");
if (!isObject(spec.canvas) || spec.canvas.width !== 1080 || spec.canvas.height !== 1440) {
  add("#/canvas must be 1080x1440");
} else {
  rejectUnknownKeys(spec.canvas, canvasKeys, "#/canvas");
}

const width = 1080;
const height = 1440;

if (!isObject(spec.assetsLock)) {
  add("#/assetsLock must be a file reference");
} else {
  validFileRef(spec.assetsLock, "#/assetsLock");
  checkFile(root, spec.assetsLock, "#/assetsLock");
}

if (!Array.isArray(spec.cards) || spec.cards.length === 0) {
  add("#/cards must contain at least one card");
} else {
  const cardIds = new Set();
  const cardFiles = new Set();
  for (const [cardIndex, card] of spec.cards.entries()) {
    const label = "#/cards/" + cardIndex;
    if (!isObject(card)) {
      add(label + " must be an object");
      continue;
    }
    rejectUnknownKeys(card, cardKeys, label);
    if (!/^P[0-9]{2}$/.test(card.id || "")) add(label + "/id must match P00");
    if (cardIds.has(card.id)) add(label + "/id is duplicated");
    cardIds.add(card.id);
    validRelativeFile(card.file, label + "/file");
    if (cardFiles.has(card.file)) add(label + "/file is duplicated");
    cardFiles.add(card.file);
    validSha(card.fileSha256, label + "/fileSha256");
    if (typeof card.purpose !== "string" || !card.purpose.trim()) {
      add(label + "/purpose must be non-empty");
    }

    const ids = new Set();
    const elementIds = new Set();
    if (!Array.isArray(card.elements) || card.elements.length === 0) {
      add(label + "/elements must contain at least one element");
    } else {
      for (const [elementIndex, element] of card.elements.entries()) {
        const elementLabel = label + "/elements/" + elementIndex;
        if (!isObject(element)) {
          add(elementLabel + " must be an object");
          continue;
        }
        rejectUnknownKeys(element, elementKeys, elementLabel);
        if (!idPattern.test(element.id || "")) add(elementLabel + "/id is invalid");
        if (ids.has(element.id)) add(elementLabel + "/id is duplicated");
        ids.add(element.id);
        elementIds.add(element.id);
        if (typeof element.role !== "string" || !element.role) add(elementLabel + "/role is required");
        if (!["text", "vector", "raster", "group", "code"].includes(element.kind)) {
          add(elementLabel + "/kind is unsupported");
        }
        validBbox(element.bbox, elementLabel + "/bbox", width, height);
        if (element.anchor !== undefined) validPoint(element.anchor, elementLabel + "/anchor", width, height);
        if (element.text !== undefined && (typeof element.text !== "string" || !element.text)) {
          add(elementLabel + "/text must be a non-empty string");
        }
        if (["text", "code"].includes(element.kind) && (typeof element.text !== "string" || !element.text)) {
          add(elementLabel + "/text is required for " + element.kind);
        }
        for (const field of ["group", "sourceRef"]) {
          if (element[field] !== undefined && (typeof element[field] !== "string" || !element[field])) {
            add(elementLabel + "/" + field + " must be a non-empty string");
          }
        }
        if (element.kind === "raster" && !isObject(element.asset)) {
          add(elementLabel + "/asset is required for raster");
        }
        if (element.asset !== undefined && validFileRef(element.asset, elementLabel + "/asset")) {
          checkFile(root, element.asset, elementLabel + "/asset");
        }
      }
    }

    if (!Array.isArray(card.connectors)) {
      add(label + "/connectors must be an array");
    } else {
      for (const [connectorIndex, connector] of card.connectors.entries()) {
        const connectorLabel = label + "/connectors/" + connectorIndex;
        if (!isObject(connector)) {
          add(connectorLabel + " must be an object");
          continue;
        }
        rejectUnknownKeys(connector, connectorKeys, connectorLabel);
        if (!idPattern.test(connector.id || "")) add(connectorLabel + "/id is invalid");
        if (ids.has(connector.id)) add(connectorLabel + "/id is duplicated");
        ids.add(connector.id);
        if (!elementIds.has(connector.from)) add(connectorLabel + "/from is unknown");
        if (!elementIds.has(connector.to)) add(connectorLabel + "/to is unknown");
        if (!Array.isArray(connector.path) || connector.path.length < 2) {
          add(connectorLabel + "/path must contain at least two points");
        } else {
          connector.path.forEach((point, pointIndex) => {
            validPoint(point, connectorLabel + "/path/" + pointIndex, width, height);
          });
        }
        if (typeof connector.arrowhead !== "boolean") add(connectorLabel + "/arrowhead must be boolean");
      }
    }

    if (!Array.isArray(card.zOrder)) {
      add(label + "/zOrder must be an array");
    } else {
      if (card.zOrder.length === 0 || card.zOrder.some((id) => typeof id !== "string" || !id)) {
        add(label + "/zOrder must contain non-empty string IDs");
      }
      const zSet = new Set(card.zOrder);
      if (zSet.size !== card.zOrder.length) add(label + "/zOrder contains duplicates");
      for (const id of ids) if (!zSet.has(id)) add(label + "/zOrder is missing " + id);
      for (const id of zSet) if (!ids.has(id)) add(label + "/zOrder contains unknown id " + id);
    }

    checkFile(root, {file: card.file, sha256: card.fileSha256}, label);
  }
}

if (errors.length) {
  console.error("SCHEMA_INVALID");
  errors.slice(0, 20).forEach((error) => console.error(sensitive(error) ? "Invalid field" : "- " + error));
  process.exit(1);
}

console.log("SCHEMA_VALID");
console.log("FILES_VALID");
