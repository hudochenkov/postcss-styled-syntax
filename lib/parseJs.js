import * as ts from 'typescript/ast';
import { API } from 'typescript/sync';
import { isStyledComponent } from './isStyledComponent.js';

/** @typedef {import('./types.d.ts').NodeData} NodeData */

/**
 * Runs TypeScript in a child process, so it's started once and reused for all files
 *
 * @type {API | undefined}
 */
let api;

/**
 *
 * @param {string} inputCode
 * @param {import('postcss').ProcessOptions} [opts]
 * @returns {NodeData[]}
 */
export function parseJs(inputCode, opts) {
	/** @type {NodeData[]} */
	let foundNodes = [];
	let hasParseErrors = false;

	// Styles are always in template literals
	if (!inputCode.includes('`')) {
		return foundNodes;
	}

	if (!api) {
		api = new API();
	}

	let retainedSourceFile = api.createSourceFile(opts?.from || 'unnamed.ts', inputCode);

	try {
		let { sourceFile } = retainedSourceFile;

		/**
		 * Recursively visits the nodes in the AST
		 *
		 * @param {ts.Node} node - The current node in the AST.
		 */
		function visit(node) {
			// eslint-disable-next-line no-bitwise -- flags can't be checked in another way
			if (node.flags & ts.NodeFlags.ThisNodeHasError) {
				hasParseErrors = true;
			}

			// Check if the node is a TaggedTemplateExpression
			if (isStyledComponent(node)) {
				if (ts.isTaggedTemplateExpression(node)) {
					let nodeCssData = getNodeCssData(node.template, inputCode, sourceFile);

					foundNodes.push(nodeCssData);
				}

				if (
					ts.isCallExpression(node) &&
					ts.isArrowFunction(node.arguments[0]) &&
					(ts.isNoSubstitutionTemplateLiteral(node.arguments[0].body) ||
						ts.isTemplateExpression(node.arguments[0].body))
				) {
					let nodeCssData = getNodeCssData(node.arguments[0].body, inputCode, sourceFile);

					foundNodes.push(nodeCssData);
				}
			}

			// Continue recursion down the tree
			node.forEachChild(visit);
		}

		visit(sourceFile);
	} finally {
		retainedSourceFile.dispose();
	}

	// Don't show parsing errors for JavaScript/TypeScript, because they are not relevant to CSS. And these errors most likely caught for user by JavaScript tools already
	return hasParseErrors ? [] : foundNodes;
}

/**
 *
 * @param {ts.TemplateExpression | ts.NoSubstitutionTemplateLiteral} template
 * @param {string} inputCode
 * @param {ts.SourceFile} sourceFile
 * @return {NodeData}
 */
function getNodeCssData(template, inputCode, sourceFile) {
	/** @type {NodeData["interpolationRanges"]} */
	let interpolationRanges = [];

	if (ts.isTemplateExpression(template)) {
		for (let templateSpan of template.templateSpans) {
			interpolationRanges.push({
				// To include `${`
				start: templateSpan.pos - 2,
				// To include `}`, which is the first character of TemplateMiddle and TemplateTail
				end: templateSpan.literal.getStart(sourceFile) + 1,
			});
		}
	}

	// `pos` includes whitespace and comments before the node, `getStart()` doesn't
	let templateStart = template.getStart(sourceFile);

	// exclude backticks
	let rangeStart = templateStart + 1;
	let rangeEnd = template.end - 1;

	let { line, character } = sourceFile.getLineAndCharacterOfPosition(templateStart);

	return {
		css: inputCode.slice(rangeStart, rangeEnd),
		interpolationRanges,
		rangeStart,
		rangeEnd,
		// Location is a start of a range, but converted into line and column
		locationStart: {
			line: line + 1,
			column: character + 2, // +1 to start count from 1, and not from 0. Another +1 to include backticks similar to range
		},
	};
}
