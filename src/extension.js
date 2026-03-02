import * as vscode from "vscode";

import words from "./words.json" with { type: "json" };

const swearSet = new Set(),
	decoder = new TextDecoder();

words.base.forEach(word => {
	swearSet.add(word);
	swearSet.add(`${word}s`);
	swearSet.add(`${word}ing`);
	swearSet.add(`${word}ed`);
	swearSet.add(`${word}er`);
	swearSet.add(`${word}ers`);
	swearSet.add(`${word}y`);
});

for (const word of words.exact) {
	swearSet.add(word);
}

const fileCounts = new Map();

let totalSwears = 0,
	isIndexing = false,
	statusBarItem;

export function activate(context) {
	statusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
	statusBarItem.tooltip = "Total swear words in workspace. Click to reindex.";
	statusBarItem.command = "prof-lint.reindex";
	statusBarItem.show();

	context.subscriptions.push(statusBarItem);

	const reindexCmd = vscode.commands.registerCommand("prof-lint.reindex", async () => {
		await indexWorkspace();

		vscode.window.showInformationMessage(`Profanity Linter: Reindexed! Found ${totalSwears} swears.`);
	});

	context.subscriptions.push(reindexCmd);

	const debounceMap = new Map();

	context.subscriptions.push(
		vscode.workspace.onDidChangeTextDocument(e => {
			const uri = e.document.uri.toString();

			if (e.document.uri.scheme !== "file") {
				return;
			}

			if (debounceMap.has(uri)) {
				clearTimeout(debounceMap.get(uri));
			}

			debounceMap.set(
				uri,
				setTimeout(() => {
					updateFileCount(uri, countSwears(e.document.getText()));
					debounceMap.delete(uri);
				}, 500)
			);
		})
	);

	context.subscriptions.push(
		vscode.workspace.onDidDeleteFiles(e => {
			for (const uri of e.files) {
				updateFileCount(uri.toString(), 0);
			}
		})
	);

	indexWorkspace();
}

function countSwears(text) {
	let count = 0,
		start = -1;

	for (let i = 0; i < text.length; i++) {
		const charCode = text.charCodeAt(i),
			isLetter = (charCode >= 65 && charCode <= 90) || (charCode >= 97 && charCode <= 122);

		if (isLetter) {
			if (start === -1) {
				start = i; // Mark start of a word
			}
		} else {
			if (start !== -1) {
				// End of a word, extract and check
				const word = text.substring(start, i).toLowerCase();

				if (swearSet.has(word)) {
					count++;
				}

				start = -1;
			}
		}
	}

	// Check final word
	if (start !== -1) {
		const word = text.substring(start).toLowerCase();

		if (swearSet.has(word)) {
			count++;
		}
	}

	return count;
}

function isBinary(buffer) {
	const length = Math.min(buffer.length, 8000);

	for (let i = 0; i < length; i++) {
		if (buffer[i] === 0) {
			return true;
		}
	}

	return false;
}

function updateFileCount(uri, newCount) {
	const oldCount = fileCounts.get(uri) || 0;

	if (oldCount !== newCount) {
		totalSwears = totalSwears - oldCount + newCount;

		if (newCount === 0) {
			fileCounts.delete(uri);
		} else {
			fileCounts.set(uri, newCount);
		}

		updateStatusBar();
	}
}

function updateStatusBar() {
	if (isIndexing) {
		statusBarItem.text = `$(sync~spin) WTF x${totalSwears}`;
	} else {
		statusBarItem.text = `WTF x${totalSwears}`;
	}
}

async function indexWorkspace() {
	if (isIndexing) {
		return;
	}

	isIndexing = true;
	fileCounts.clear();
	totalSwears = 0;
	updateStatusBar();

	const files = await vscode.workspace.findFiles(
		"**/*.*",
		"**/{node_modules,.git,dist,out,build,coverage,venv,*.png,*.jpg,*.jpeg,*.gif,*.ico,*.svg,*.woff,*.woff2,*.ttf,*.eot,*.pdf,*.zip,*.tar,*.gz}/**"
	);

	// Process in larger batches for speed
	for (let i = 0; i < files.length; i += 500) {
		const batch = files.slice(i, i + 500);

		await Promise.all(
			batch.map(async fileUri => {
				try {
					const uint8Array = await vscode.workspace.fs.readFile(fileUri);

					if (isBinary(uint8Array)) {
						return;
					}

					const text = decoder.decode(uint8Array),
						count = countSwears(text);

					if (count > 0) {
						fileCounts.set(fileUri.toString(), count);
						totalSwears += count;

						if (totalSwears % 10 === 0) {
							updateStatusBar();
						}
					}
				} catch {}
			})
		);
	}

	isIndexing = false;

	updateStatusBar();
}

export function deactivate() {
	fileCounts.clear();
}
