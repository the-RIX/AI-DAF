# AI Delegation Accountability Framework (AI-DAF)

**Know which code a human has signed off on, function by function.**

When AI writes code, a person still answers for it, but later it's hard to tell which parts someone has actually checked. This project keeps a record: which functions a person has approved, and which still need a review.

This is about accountability. It doesn't compare humans with AI, and it doesn't blame anyone for using AI. Code written by AI and checked by a human is exactly what it's for.

![Map of this repository, coloured by origin and human review](accountability_map.svg)

_This repository in its own map. Bigger means more lines of code, and the colour shows the label._

| Label   | Written by | Has a human signed off on it? |
| ------- | ---------- | ----------------------------- |
| **H**   | Human      | Yes, they wrote it            |
| **AIH** | AI         | Yes, they checked it          |
| **AI**  | AI         | Not yet                       |
| **U**   | Unknown    | Unknown                       |

**H** and **AIH** mean that a person has approved the code. They don't guarantee that it's safe.

## Get started

You need macOS or Linux, Python 3.12 or newer, and [uv](https://docs.astral.sh/uv/).

1. Copy the `.claude/` and `accountability/` folders into your project. If you already have a `.claude/settings.json`, merge the hooks into it.
2. Use Claude Code as usual. Every function it writes or changes is marked **AI** in `accountability.json`.
3. Review the code, open the editor, and set a function to **AIH** to sign off on it:

```bash
python3 accountability/editor.py
```

To share the map, press **Export** in the editor. It creates an overview picture and an in-detail web page.

## Run options

| Command                                         | What it does                                                                     |
| ----------------------------------------------- | -------------------------------------------------------------------------------- |
| `python3 accountability/editor.py`              | Opens the editor in your browser                                                 |
| `python3 accountability/editor.py --port 9000`  | Uses another port, instead of 8765                                               |
| `python3 accountability/editor.py --no-browser` | Starts the editor and only prints its address                                    |
| `python3 accountability/editor.py --html`       | Creates only the web page, `accountability_map.html`, without opening the editor |
| `python3 accountability/map.py`                 | Creates the web page and the picture, `accountability_map.svg`                   |

Each command works on the project that contains the `accountability/` folder. For another project, add its path, such as `python3 accountability/editor.py path/to/project`.

The web page contains your code, so check it before you publish it.

## Good to know

- **AI changes reset the label.** The function goes back to **AI** until someone checks it again. Edits by a human don't change the label.
- **Most common languages work,** including Python, JavaScript, TypeScript, Go, Rust, Java, C and C++.
- **Files without functions get one label.** In other files, only the functions are logged for now.
- **The AI model is only saved when the hook logs a change.** I know adding it by hand should be possible, and it might come in the future.

## Considerations and ideas

**Keep in mind**

- **Testing is still up to you.** Developers are expected to test and quality-check any code they write or sign off on.
- **Unversioned files are on the map too.** The exported web page can include their contents, so API keys or passwords could leak. Only files in `.gitignore` are left out completely.

**Could come later**

- Showing test coverage on the map.
- Tracking code outside functions.
- Adding the AI model by hand.
- more...
