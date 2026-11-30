import path from "node:path";
import fs from "node:fs";
import ts from "typescript";

export function scopedClass(name, file) {
  return path.basename(file, ".module.css").replace(/[^a-z0-9_-]/gi, "_") + "__" + name;
}

// Read actual tags, stylesheet modules, classes and enclosing layouts. Each shell
// gets identical long content so scrolling can be measured across every template.
export function inventoryWindows() {
  const root = path.resolve("src"),
    result = [];
  for (const file of fs.readdirSync(root, { recursive: true }).filter((file) => file.endsWith(".tsx"))) {
    const source = ts.createSourceFile(
      file,
      fs.readFileSync(path.join(root, file), "utf8"),
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TSX,
    );
    const styles = new Map();
    for (const item of source.statements)
      if (
        ts.isImportDeclaration(item) &&
        item.importClause?.name &&
        item.moduleSpecifier.text.endsWith(".module.css")
      )
        styles.set(item.importClause.name.text, item.moduleSpecifier.text);
    function classes(expr) {
      if (!expr) return "";
      if (ts.isStringLiteralLike(expr)) return expr.text;
      if (ts.isJsxExpression(expr)) return classes(expr.expression);
      if (ts.isPropertyAccessExpression(expr) && styles.has(expr.expression.getText()))
        return scopedClass(expr.name.text, styles.get(expr.expression.getText()));
      if (ts.isTemplateExpression(expr))
        return (
          expr.head.text +
          expr.templateSpans.map((span) => classes(span.expression) + span.literal.text).join("")
        );
      if (ts.isConditionalExpression(expr)) return classes(expr.whenTrue) + " " + classes(expr.whenFalse);
      if (ts.isBinaryExpression(expr)) return classes(expr.left) + " " + classes(expr.right);
      return "";
    }
    function shell(node) {
      const attr = (name) =>
        node.attributes.properties.find((p) => ts.isJsxAttribute(p) && p.name.getText() === name)
          ?.initializer;
      return {
        tag: node.tagName.getText(),
        classes: classes(attr("className")).trim(),
        role: classes(attr("role")),
      };
    }
    function walk(node) {
      if (ts.isJsxOpeningElement(node)) {
        const panel = shell(node);
        if (panel.tag === "dialog" || ["dialog", "alertdialog"].includes(panel.role)) {
          const parents = [];
          let current = node.parent.parent;
          while (current) {
            if (ts.isJsxElement(current)) {
              const ancestor = shell(current.openingElement);
              if (/^[a-z]/.test(ancestor.tag) && ancestor.classes) parents.unshift(ancestor);
            }
            current = current.parent;
          }
          const template = node.parent.getText();
          if (!/data-window-dismiss|(?:title|aria-label)="Cerrar"|onCancel=|onClose=/.test(template))
            throw Error("Falta cierre accesible en " + file);
          result.push({
            file: file.replaceAll("\\", "/"),
            line: 1 + source.getLineAndCharacterOfPosition(node.getStart()).line,
            panel,
            parents,
          });
        }
      }
      ts.forEachChild(node, walk);
    }
    walk(source);
  }
  return result;
}
