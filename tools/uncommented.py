#!/usr/bin/env python3
"""Functions without a comment. Every one should have a line in plain English that says what it's for.

    python3 tools/uncommented.py               the whole repo
    python3 tools/uncommented.py www tests     only these files or folders

It looks at:

- functions with a name, however they come by it: function a(), const a = () =>, b.a = () =>, a: () => or a() {}
- those that the browser or a timer calls, as in button.addEventListener('click', () => ...), when that takes
  more than three lines
- both of these in scripts too that a Python file has in quotes
- in Swift, Java and Gradle: functions, initializers, constructors, closures with a name, tasks and SwiftUI views

What counts as a comment: one right above, one at the end of the function's own first line, or a Python docstring.
A heading such as "// ------ the court ------" doesn't, as it isn't about the function that comes after it. Other
functions without a name, such as the one in cards.forEach((c) => ...), don't need any. Functions that do nothing, such as
the stand-ins in the tests (save: () => {}), can share one comment: the one above the first line of them.

It came from AtmosphericSolitaire, where it only reads scripts, pages and Python.
"""
import argparse, ast, bisect, pathlib, re, subprocess

ROOT = pathlib.Path(__file__).resolve().parent.parent
NAME = r'[A-Za-z_$][\w$]*'
KEYWORDS = set('if for while switch catch return function else do try with new typeof await super'.split())
HEADING = re.compile(r'^(//|#)\s*-{3,}|-{3,}\s*$')

# How a function with a name starts, in a script without its texts and comments (see `plain`)
DECLARED = re.compile(rf'(?:\bexport\s+)?(?:\bdefault\s+)?(?:\basync\s+)?\bfunction\b\s*\*?\s*({NAME})\s*(?=\()')
GIVEN = re.compile(rf'''({NAME}(?:\.{NAME})*|'~*'|"~*"|\d+)\s*([=:])\s*(?:async\b\s*)?(?=function\b|\(|{NAME}\s*=>)''')
METHOD = re.compile(rf'''(?:\b(?:async|static|get|set)\s+|\*\s*)*({NAME}|'~*'|"~*")\s*(?=\()''')
CALLED = re.compile(r'\b(addEventListener|setTimeout|setInterval)\s*(?=\()')
# what stands before a name when it's given a function: `const`, or more names for the same one
FIRST = re.compile(rf'(?:(?:\bexport\s+)?\b(?:const|let|var)\s+)?(?:{NAME}(?:\.{NAME})*\s*=\s*)*$')
# a function that does nothing
EMPTY = re.compile(rf'(?:{NAME}\s*[:=]\s*)?(?:async\s+)?(?:function\s*)?(?:{NAME}\s*)?\([^()]*\)\s*(?:=>\s*)?\{{\s*\}}')
ARROW, BODY = re.compile(r'\s*=>'), re.compile(r'\s*\{')


def plain(code):
    """A script with nothing in its texts (only ~~~), comments and patterns, but as long as before. And where its comments are."""
    out, comments = list(code), []
    inside = []  # for each ${ in a text that's open: how many brackets are open in it
    i, last = 0, ''  # (the last characters that weren't spaces)

    def hide(start, end, by=' '):
        """Put something else in place of a piece of it."""
        for k in range(start, min(end, len(out))):
            if out[k] != '\n':
                out[k] = by

    while i < len(code):
        c, start = code[i], i
        if code.startswith(('//', '/*'), i):
            end = code.find('\n', i) if code[i + 1] == '/' else code.find('*/', i + 2) + 2
            i = end if end > i else len(code)
            comments.append((start, i))
            hide(start, i)
            continue
        if c in '\'"':
            i += 1
            while i < len(code) and code[i] not in (c, '\n'):
                i += 2 if code[i] == '\\' else 1
            hide(start + 1, i, '~')
        elif c == '`' or (c == '}' and inside and not inside[-1]):
            if c == '}':
                inside.pop()
            i += 1
            while i < len(code) and code[i] != '`' and not code.startswith('${', i):
                i += 2 if code[i] == '\\' else 1
            hide(start + 1, i, '~')
            if code.startswith('${', i):
                inside.append(0)
                i += 1
        elif c == '/' and (not last or last[-1] in '(,=:[!&|?{};+-*%~^<>' or re.search(r'\b(return|typeof|case|of|in)$', last)):
            i += 1
            among = False  # in a [ ], where a / doesn't end it
            while i < len(code) and code[i] != '\n' and (among or code[i] != '/'):
                among = code[i] == '[' or (among and code[i] != ']')
                i += 2 if code[i] == '\\' else 1
            hide(start + 1, i)
        elif c in '{}' and inside:
            inside[-1] += 1 if c == '{' else -1
        i += 1
        if not c.isspace():
            last = (last + c)[-8:]
        elif last and last[-1] != ' ' and (last[-1].isalnum() and i < len(code) and code[i].isalnum()):
            last += ' '
    return ''.join(out), comments


def brackets(text):
    """Where each bracket that opens is closed, and for every place the kind of bracket that it's in."""
    closed, within, still = {}, [], []
    for i, c in enumerate(text):
        if c in ')]}' and still:
            closed[still.pop()] = i
        within.append(text[still[-1]] if still else '{')
        if c in '([{':
            still.append(i)
    return closed, within


def functions(text):
    """The functions that need a comment: where each of them starts, in a plain script."""
    closed, within = brackets(text)

    def before(i):
        """The last character before this place that isn't a space."""
        i -= 1
        while i >= 0 and text[i].isspace():
            i -= 1
        return text[i] if i >= 0 else ''

    def follows(what, i):
        """Does this come right after the bracket that opens here is closed?"""
        return what.match(text, closed.get(i, len(text)) + 1) is not None

    named = set()  # (those with a name that a timer calls: one comment is enough)
    for m in CALLED.finditer(text):
        what = text[m.end() + 1:closed.get(m.end(), m.end())]
        if what.count('\n') <= 2 or not re.search(r'=>|\bfunction\b', what):
            continue
        named.add(m.end() + 1 + len(what) - len(what.lstrip()))
        # from the start of the statement on, which may be some lines higher up
        line = text.rfind('\n', 0, m.start()) + 1
        while line and text[text.rfind('\n', 0, line - 1) + 1:line].strip() and before(line) not in (';', '{', '}'):
            line = text.rfind('\n', 0, line - 1) + 1
        while text[line].isspace():
            line += 1
        yield line
    for m in DECLARED.finditer(text):
        if m.start() not in named:
            yield m.start()
    for m in GIVEN.finditer(text):
        if text[m.end()] == '(' and not follows(ARROW, m.end()):
            continue
        start = m.start()
        if m[2] == ':':
            if within[start] != '{' or before(start) not in ('{', ','):
                continue  # (it's a choice, as in a ? b : (c) => d)
        elif within[start] == '(':
            continue  # (what's used when an argument is missing)
        else:
            start -= len(FIRST.search(text[max(0, start - 200):start])[0])
        yield start
    for m in METHOD.finditer(text):
        if m[1] not in KEYWORDS and within[m.start()] == '{' and before(m.start()) in ('{', '}', ',', ';') and follows(BODY, m.end()):
            yield m.start()


def missing(code, said=False):
    """The functions in a script that have no comment: [line number, ...]. said: there's one above the script itself."""
    text, comments = plain(code)
    comments = [(a, b) for a, b in comments if not HEADING.search(code[a:b])]
    starts, ends = [a for a, _ in comments], [b for _, b in comments]

    def right_above(i):
        """Is there a comment, and then nothing until this place?"""
        n = bisect.bisect_right(ends, i)
        if n == 0 or code[ends[n - 1]:i].strip():
            return False
        alone = not code[code.rfind('\n', 0, starts[n - 1]) + 1:starts[n - 1]].strip()
        return alone or '\n' not in code[starts[n - 1]:i]  # (one at the end of the line before is about that line)

    all_starts = sorted(set(functions(text)))
    idle = {}  # for each line with a function in it, by where the line starts: do all of its functions do nothing?
    for start in all_starts:
        line = text.rfind('\n', 0, start) + 1
        idle[line] = idle.get(line, True) and EMPTY.match(text, start) is not None

    def shared(line):
        """Is this in a run of lines whose functions all do nothing, with a comment above the first of them?"""
        while idle.get(line):
            if right_above(line + len(text[line:]) - len(text[line:].lstrip())):
                return True
            line = text.rfind('\n', 0, max(line - 1, 0)) + 1 if line else -1
        return False

    found, seen = [], set()
    for start in all_starts:
        line, end = text.rfind('\n', 0, start) + 1, text.find('\n', start) % (len(text) + 1)
        first = line not in seen  # (a comment above the line is about the first one in it)
        seen.add(line)
        if right_above(start) or bisect.bisect(starts, start) < bisect.bisect(starts, end):
            continue
        if shared(line):
            continue
        if first and (right_above(line + len(text[line:end]) - len(text[line:end].lstrip())) or (said and not line)):
            continue
        found.append(code.count('\n', 0, start) + 1)
    return found


def in_python(code):
    """The functions in a Python file that have no comment, and those in its scripts: [line number, ...]."""
    lines, tree = code.split('\n'), ast.parse(code)
    found = []

    def said(n):
        """Is there a comment right above line n, or at its end?"""
        if re.search(r'\s#\s', lines[n - 1]):
            return True
        up = n - 2
        while up >= 0 and (not lines[up].strip() or lines[up].lstrip().startswith('@')):
            up -= 1  # (past empty lines and decorators)
        return up >= 0 and lines[up].lstrip().startswith('#') and not HEADING.search(lines[up].strip())

    kinds = (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef, ast.Module)
    about = {id(node.body[0].value) for node in ast.walk(tree) if isinstance(node, kinds) and ast.get_docstring(node)}
    for node in ast.walk(tree):
        if isinstance(node, kinds[:2]) and not ast.get_docstring(node) and not said(node.lineno):
            found.append(node.lineno)
        elif isinstance(node, ast.Assign) and isinstance(node.value, ast.Lambda) and not said(node.lineno):
            found.append(node.lineno)
        elif isinstance(node, ast.Constant) and isinstance(node.value, str) and id(node) not in about and re.search(r'=>|\bfunction\b', node.value):
            found += [node.lineno + n - 1 for n in missing(node.value, said(node.lineno))]
    return sorted(set(found))


def in_page(code):
    """The functions in the scripts of a page that have no comment: [line number, ...]."""
    scripts = re.finditer(r'<script(?![^>]*(?:src=|json|importmap))[^>]*>(.*?)</script>', code, re.S)
    return [code.count('\n', 0, m.start(1)) + n for m in scripts for n in missing(m[1])]


# How a function starts in the apps' own code. Java's are all methods or constructors; "else if (...) {" and such aren't.
NATIVE = {
    '.swift': re.compile(r'^\s*(?:@\w+(?:\([^)]*\))?\s+)*(?:\w+(?:\(\w+\))?\s+)*(?:func\s+\w+|init\s*[(<]|var\s+\w+\s*:\s*some\s+\w+\s*\{)'),
    '.java': re.compile(r'^\s*(?:@\w+(?:\([^)]*\))?\s+)*(?:(?:public|protected|private|static|final|synchronized)\s+)*(?:(?!return\b|new\b|else\b|throw\b)[\w.<>\[\],?]+\s+)?'
                        r'(?!if\b|for\b|while\b|switch\b|catch\b|try\b|synchronized\b|super\b|this\b)\w+\s*\([^;={}]*\)\s*(?:throws\s+[\w.,\s]+)?\{'),
    '.gradle': re.compile(r'^\s*def\s+\w+\s*=\s*(?:\{|tasks\.register)'),
}


def in_native(kind):
    """What reads the files of one of these kinds."""

    def read(code):
        """The functions in such a file that have no comment: [line number, ...]."""
        lines, found = code.split('\n'), []
        for n, line in enumerate(lines):
            if not NATIVE[kind].match(line) or re.search(r'\s//\s', line):
                continue
            up = n - 1
            while up >= 0 and re.fullmatch(r'\s*@\w+(?:\(.*\))?\s*', lines[up]):
                up -= 1  # (past annotations such as @Override)
            above = lines[up].strip() if up >= 0 else ''
            if not (above.startswith('//') or above.endswith('*/')) or HEADING.search(above):
                found.append(n + 1)
        return found

    return read


KINDS = {'.js': missing, '.mjs': missing, '.html': in_page, '.py': in_python, **{kind: in_native(kind) for kind in NATIVE}}


def main():
    """List them, file by file, and end with how many there are."""
    args = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    args.add_argument('files', nargs='*', help='only these files or folders')
    asked = args.parse_args().files
    for name in asked:
        if not (ROOT / name).exists():
            args.error(f'{name} is not in the repo')
    names = subprocess.run(['git', '-C', str(ROOT), 'ls-files', '--cached', '--others', '--exclude-standard', '--', *asked],
                           capture_output=True, text=True, check=True).stdout.split('\n')
    total = 0
    for name in names:
        file = ROOT / name
        if file.suffix not in KINDS or not file.is_file():
            continue
        code = file.read_text(encoding='utf8')
        found = KINDS[file.suffix](code)
        total += len(found)
        if found:
            lines = code.split('\n')
            print(f'{name}: {len(found)}')
            print('\n'.join(f'  {n:5d}  {lines[n - 1].strip()[:100]}' for n in found))
    print(f'{total} without a comment')


if __name__ == '__main__':
    main()
