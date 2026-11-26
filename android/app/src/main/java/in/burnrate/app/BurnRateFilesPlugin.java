package in.burnrate.app;

import android.net.Uri;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.util.UUID;

@CapacitorPlugin(name = "BurnRateFiles")
public class BurnRateFilesPlugin extends Plugin {
    @PluginMethod
    public void prepare(PluginCall call) {
        String name = call.getString("name");
        String data = call.getString("data");
        if (name == null || !name.matches("[A-Za-z0-9_-][A-Za-z0-9._-]{0,199}") || data == null) {
            call.reject("Invalid BurnRate report.");
            return;
        }
        File cache = new File(getContext().getCacheDir(), "burnrate-shared-files");
        File[] previousExports = cache.listFiles();
        long expiry = System.currentTimeMillis() - 86_400_000;
        if (previousExports != null) {
            for (File previous : previousExports) {
                if (previous.lastModified() >= expiry) continue;
                File[] files = previous.listFiles();
                if (files != null) for (File file : files) file.delete();
                previous.delete();
            }
        }
        File folder = new File(cache, UUID.randomUUID().toString());
        File report = new File(folder, name);
        try {
            if (!folder.mkdirs()) throw new IOException("Could not create report cache directory.");
            try (FileOutputStream output = new FileOutputStream(report)) {
                output.write(Base64.decode(data, Base64.DEFAULT));
            }
            call.resolve(new JSObject().put("uri", Uri.fromFile(report).toString()));
        } catch (IOException | IllegalArgumentException error) {
            report.delete();
            folder.delete();
            call.reject("The report could not be prepared for sharing.");
        }
    }
}
