// Prevent per-screen symbol scaling and icon-button geometry from drifting again.
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import postcss from "postcss";
const root = path.resolve(import.meta.dirname, "..");
const errors = [];
for (const file of fs.readdirSync(path.join(root, "src"), {
  recursive: true,
})) {
  const absolute = path.join(root, "src", file);
  // readdir returns Windows backslashes; use one format for policy comparisons.
  const relative = file.replaceAll("\\", "/");
  if (file.endsWith(".tsx")) {
    const source = ts.createSourceFile(
      file,
      fs.readFileSync(absolute, "utf8"),
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TSX,
    );
    const visit = (node) => {
      if (
        (ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) &&
        node.tagName.getText(source) === "Icon"
      )
        for (const attr of node.attributes.properties)
          if (
            ts.isJsxAttribute(attr) &&
            ["size", "style"].includes(attr.name.text)
          )
            errors.push(
              `${file}: Icon ${attr.name.text} must use a shared semantic scale`,
            );
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  if (file.endsWith(".css")) {
    postcss.parse(fs.readFileSync(absolute, "utf8")).walkRules((rule) =>
      rule.walkDecls((decl) => {
        if (
          ["--symbol-size", "--symbol-font"].includes(decl.prop) &&
          relative !== "design/control-tokens.css"
        )
          errors.push(`${file}: ${decl.prop} must live in shared tokens`);
        if (
          /icon-button|\[data-icon-button\]|\.browser-tab-close|\.journal-favorite|\.notes-table-handles button/.test(
            rule.selector,
          ) &&
          ["width", "height", "padding", "border-radius"].includes(decl.prop) &&
          /\d+(?:px|rem|em|%)/.test(decl.value)
        )
          errors.push(
            `${file}: ${rule.selector} ${decl.prop} must reference a shared role`,
          );
      }),
    );
  }
}
if (errors.length) {
  process.stderr.write(errors.join("\n") + "\n");
  process.exitCode = 1;
} else console.log("Shared icon scales and control geometry: consistent");
