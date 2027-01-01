// Require functions with 3+ parameters to put "(", each parameter and ")" on their own lines.
// Declarations only: unlike @stylistic/function-paren-newline, call arguments are not checked.
const MIN_PARAMS = 3;

export default {
  meta: {
    type: 'layout',
    fixable: 'whitespace',
    messages: { separateLines: 'Put each of the {{count}} parameters on its own line.' },
    schema: [],
  },
  create(context) {
    const { sourceCode } = context;

    function check(node) {
      const { params } = node;
      if (params.length < MIN_PARAMS) {
        return;
      }
      const first = params[0];
      const last = params.at(-1);
      const openParen = sourceCode.getTokenBefore(first);
      let closeParen = sourceCode.getTokenAfter(last);
      if (closeParen.value === ',') {
        closeParen = sourceCode.getTokenAfter(closeParen);
      }
      const isLaidOut = openParen.loc.end.line < first.loc.start.line &&
        last.loc.end.line < closeParen.loc.start.line &&
        params.every((param, index) => index === 0 || params[index - 1].loc.end.line < param.loc.start.line);
      if (isLaidOut) {
        return;
      }
      context.report({
        node,
        loc: {
          start: openParen.loc.start,
          end: closeParen.loc.end,
        },
        messageId: 'separateLines',
        data: { count: params.length },
        fix(fixer) {
          const range = [openParen.range[0], closeParen.range[1]];
          // Leave code with comments for a human to format.
          if (sourceCode.getCommentsInside(node).some((comment) => comment.range[0] >= range[0] && comment.range[1] <= range[1])) {
            return null;
          }
          const baseIndent = /^\s*/.exec(sourceCode.lines[openParen.loc.start.line - 1])[0];
          const paramIndent = baseIndent + '  ';
          const text = params.map((param) => paramIndent + sourceCode.getText(param) + ',').join('\n');
          return fixer.replaceTextRange(range, '(\n' + text + '\n' + baseIndent + ')');
        },
      });
    }
    return {
      FunctionDeclaration: check,
      FunctionExpression: check,
      ArrowFunctionExpression: check,
    };
  },
};
