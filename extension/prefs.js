// SPDX-License-Identifier: GPL-3.0-or-later

import Adw from 'gi://Adw';
import Gio from 'gi://Gio';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

export default class VideoMicNtgPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const restoreRow = new Adw.SwitchRow({
            title: 'Restore the monitor when the microphone starts',
            subtitle: 'The microphone turns its direct monitor on at 0 dB every time it is plugged in. ' +
                'With this on, the switch position and level last chosen in the menu are applied again.',
        });
        this.getSettings().bind('restore-monitor', restoreRow, 'active', Gio.SettingsBindFlags.DEFAULT);

        const group = new Adw.PreferencesGroup({title: 'Direct monitor'});
        group.add(restoreRow);
        const page = new Adw.PreferencesPage();
        page.add(group);
        window.add(page);
    }
}
