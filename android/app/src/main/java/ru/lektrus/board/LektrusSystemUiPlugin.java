package ru.lektrus.board;

import android.content.Intent;
import android.net.Uri;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Board display controls and a fixed official information page only.
 * Lektrus is not a package installer or executable downloader. */
@CapacitorPlugin(name = "LektrusSystemUi")
public class LektrusSystemUiPlugin extends Plugin {
    @PluginMethod
    public void openAndroidReleasePage(PluginCall call) {
        getBridge().executeOnMainThread(() -> {
            try {
                getActivity().startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse("https://lektrus.ru/#download")).addCategory(Intent.CATEGORY_BROWSABLE));
                call.resolve();
            } catch (Exception error) {
                call.reject("Не удалось открыть страницу загрузки", error);
            }
        });
    }

    @PluginMethod
    public void setBoardMode(PluginCall call) {
        Boolean enabled = call.getBoolean("enabled");
        if (enabled == null) {
            call.reject("Missing board-mode flag");
            return;
        }
        ((MainActivity) getActivity()).setBoardMode(enabled);
        call.resolve();
    }
}
