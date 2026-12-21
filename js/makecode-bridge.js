/**
 * Official Microsoft MakeCode for micro:bit (controller=1) Bridge
 * Manages per-micro:bit MakeCode iframes, workspacesync / workspacesave / importproject /
 * compile (.hex export) / importfile (.hex import) via postMessage.
 */
(function (global) {
  'use strict';

  // Note: Do NOT pass ws=mem! controller=1 without ws=mem activates MakeCode's iframeworkspace,
  // which sends workspacesync on load and workspacesave to the parent window on every edit.
  const MAKECODE_BASE = 'https://makecode.microbit.org/?controller=1&nocookiebanner=1';

  class MakeCodeBridge {
    constructor(callbacks = {}) {
      this.callbacks = callbacks; // onProjectUpdated(boardId, files), onHexDownloaded(boardId, hexText, name), onReady(boardId)
      this.instances = new Map(); // boardId -> { iframe, ready, synced, pendingImport, name, role, project, saveWaiters }
      this._boundMessage = (ev) => this._onMessage(ev);
      window.addEventListener('message', this._boundMessage, false);
    }

    buildPxtJson(name, role) {
      const deps = {
        core: '*',
        radio: '*',
        microphone: '*'
      };
      if (role === 'robot') {
        deps.maqueen = 'github:dfrobot/pxt-maqueen#v1.7.3';
        deps.neopixel = 'github:microsoft/pxt-neopixel#v0.7.5';
      }
      return JSON.stringify({
        name: name || 'MaqueenSim',
        description: '',
        dependencies: deps,
        files: ['main.blocks', 'main.ts'],
        preferredEditor: 'tsprj'
      }, null, 4);
    }

    createProjectPayload(name, role, codeTs, codePy) {
      const text = {
        'pxt.json': this.buildPxtJson(name, role),
        'main.ts': codeTs || '// Écrivez votre code micro:bit ici\n',
        'main.blocks': '<xml xmlns="https://developers.google.com/blockly/xml"></xml>'
      };
      if (codePy) text['main.py'] = codePy;
      return { text };
    }

    mountBoard(boardId, containerEl, initialName, role, initialCodeTs, initialCodePy) {
      if (this.instances.has(boardId)) {
        return this.instances.get(boardId);
      }
      const iframe = document.createElement('iframe');
      iframe.className = 'makecode-iframe';
      iframe.setAttribute('allow', 'usb; serial; hid; microphone');
      iframe.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-popups allow-downloads allow-modals allow-forms');
      iframe.src = `${MAKECODE_BASE}&frameid=${encodeURIComponent(boardId)}`;

      containerEl.appendChild(iframe);

      const entry = {
        boardId,
        iframe,
        ready: false,
        synced: false,
        pendingImport: false,
        name: initialName,
        role,
        project: this.createProjectPayload(initialName, role, initialCodeTs, initialCodePy),
        saveWaiters: []
      };
      this.instances.set(boardId, entry);
      return entry;
    }

    unmountBoard(boardId) {
      const entry = this.instances.get(boardId);
      if (!entry) return;
      this._resolveSaveWaiters(entry, false);
      if (entry.iframe && entry.iframe.parentNode) {
        entry.iframe.parentNode.removeChild(entry.iframe);
      }
      this.instances.delete(boardId);
    }

    showOnlyBoard(boardId) {
      for (const [id, entry] of this.instances.entries()) {
        const active = id === boardId;
        entry.iframe.style.visibility = active ? 'visible' : 'hidden';
        entry.iframe.style.pointerEvents = active ? 'auto' : 'none';
        entry.iframe.style.zIndex = active ? '2' : '0';
      }
    }

    _post(boardId, msg) {
      const entry = this.instances.get(boardId);
      if (!entry || !entry.iframe || !entry.iframe.contentWindow) return false;
      try {
        entry.iframe.contentWindow.postMessage(msg, '*');
        return true;
      } catch (_) {
        return false;
      }
    }

    _resolveSaveWaiters(entry, saved) {
      if (!entry || !entry.saveWaiters || !entry.saveWaiters.length) return;
      const waiters = entry.saveWaiters.splice(0);
      for (const fn of waiters) fn(saved);
    }

    importCode(boardId, name, role, codeTs, codePy, filesOverride) {
      const entry = this.instances.get(boardId);
      if (!entry) return;
      entry.name = name;
      entry.role = role;
      entry.project = filesOverride
        ? { text: filesOverride }
        : this.createProjectPayload(name, role, codeTs, codePy);

      if (entry.ready) {
        entry.pendingImport = false;
        const reqId = 'imp_' + Math.random().toString(36).slice(2);
        entry.importing = true;
        entry.importReqId = reqId;
        clearTimeout(entry._importTimer);
        entry._importTimer = setTimeout(() => { entry.importing = false; }, 2500);
        this._post(boardId, {
          type: 'pxteditor',
          id: reqId,
          action: 'importproject',
          project: entry.project,
          response: true
        });
      } else if (entry.synced) {
        // workspacesync already ran with older code; queue a single import when ready
        entry.pendingImport = true;
        entry.importing = true;
      }
    }

    importHexFile(boardId, filename, hexString) {
      const entry = this.instances.get(boardId);
      if (!entry || !entry.ready) return false;
      return this._post(boardId, {
        type: 'importfile',
        filename: filename || 'project.hex',
        parts: [hexString]
      });
    }

    switchEditor(boardId, mode) {
      const actionMap = {
        blocks: 'switchblocks',
        ts: 'switchjavascript',
        py: 'switchpython'
      };
      const action = actionMap[mode];
      if (!action) return;
      this._post(boardId, {
        type: 'pxteditor',
        id: 'sw_' + Math.random().toString(36).slice(2),
        action
      });
    }

    openExtensions(boardId) {
      this._post(boardId, {
        type: 'pxteditor',
        id: 'ext_' + Math.random().toString(36).slice(2),
        action: 'showextensions'
      });
    }

    requestSave(boardId) {
      const entry = this.instances.get(boardId);
      if (!entry || !entry.ready) return false;
      return this._post(boardId, {
        type: 'pxteditor',
        id: 'save_' + Math.random().toString(36).slice(2),
        action: 'saveproject',
        response: true
      });
    }

    /**
     * Request a save from MakeCode and wait until workspacesave arrives (or timeoutMs elapses).
     */
    requestSaveAsync(boardId, timeoutMs = 450) {
      const entry = this.instances.get(boardId);
      if (!entry || !entry.ready || entry.importing) return Promise.resolve(false);
      return new Promise((resolve) => {
        let done = false;
        const finish = (ok) => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          resolve(ok);
        };
        const timer = setTimeout(() => finish(false), timeoutMs);
        entry.saveWaiters.push(finish);
        if (!this.requestSave(boardId)) {
          finish(false);
        }
      });
    }

    requestCompileHex(boardId) {
      const entry = this.instances.get(boardId);
      if (!entry || !entry.ready) return false;
      return this._post(boardId, {
        type: 'pxteditor',
        id: 'cmp_' + Math.random().toString(36).slice(2),
        action: 'compile',
        response: true
      });
    }

    _findBoardBySource(sourceWin) {
      for (const entry of this.instances.values()) {
        if (entry.iframe && entry.iframe.contentWindow === sourceWin) return entry;
      }
      return null;
    }

    _onMessage(ev) {
      const entry = this._findBoardBySource(ev.source);
      if (!entry) return;
      const msg = ev.data;
      if (!msg || typeof msg !== 'object') return;

      if (msg.type === 'pxthost') {
        if (msg.action === 'workspacesync') {
          entry.synced = true;
          entry.pendingImport = false;
          entry.importing = false;
          const reply = Object.assign({}, msg, {
            success: true,
            projects: [entry.project]
          });
          entry.iframe.contentWindow.postMessage(reply, '*');
          return;
        }
        if (msg.action === 'workspaceloaded' || msg.action === 'workspacereset') {
          if (msg.response) {
            entry.iframe.contentWindow.postMessage(Object.assign({}, msg, { success: true }), '*');
          }
          return;
        }
        if (msg.action === 'editorcontentloaded') {
          const firstReady = !entry.ready;
          entry.ready = true;
          if (entry.pendingImport) {
            entry.pendingImport = false;
            const reqId = 'init_' + Math.random().toString(36).slice(2);
            entry.importing = true;
            entry.importReqId = reqId;
            clearTimeout(entry._importTimer);
            entry._importTimer = setTimeout(() => { entry.importing = false; }, 2500);
            this._post(entry.boardId, {
              type: 'pxteditor',
              id: reqId,
              action: 'importproject',
              project: entry.project,
              response: true
            });
          }
          if (firstReady && this.callbacks.onReady) {
            this.callbacks.onReady(entry.boardId);
          }
          return;
        }
        if (msg.action === 'workspacesave' && msg.project && msg.project.text) {
          if (entry.importing) {
            this._resolveSaveWaiters(entry, false);
            return;
          }
          entry.project = msg.project;
          if (this.callbacks.onProjectUpdated) {
            this.callbacks.onProjectUpdated(entry.boardId, msg.project.text);
          }
          this._resolveSaveWaiters(entry, true);
          return;
        }
      }

      if (msg.type === 'pxteditor' && typeof msg.id === 'string' && msg.id === entry.importReqId) {
        clearTimeout(entry._importTimer);
        entry.importing = false;
      }

      // Resolve saveproject response even if no file diff triggered workspacesave
      if (msg.type === 'pxteditor' && typeof msg.id === 'string' && msg.id.startsWith('save_')) {
        if (!entry.importing && msg.resp && msg.resp.text && this.callbacks.onProjectUpdated) {
          entry.project = msg.resp;
          this.callbacks.onProjectUpdated(entry.boardId, msg.resp.text);
        }
        // Give workspacesave a brief microtask window, then resolve any remaining waiters
        setTimeout(() => this._resolveSaveWaiters(entry, !entry.importing), 40);
      }

      // Real Universal Hex compiled by MakeCode
      if (msg.download) {
        if (this.callbacks.onHexDownloaded) {
          this.callbacks.onHexDownloaded(entry.boardId, msg.download, msg.name || entry.name);
        }
      }
    }
  }

  global.MakeCodeBridge = MakeCodeBridge;
})(window);
