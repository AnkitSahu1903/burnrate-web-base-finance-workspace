package in.burnrate.app;

import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.AtomicFile;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.Arrays;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

@CapacitorPlugin(name = "BurnRateSession")
public class BurnRateSessionPlugin extends Plugin {
    private static final String KEY_ALIAS = "BurnRateSession";
    private static final String KEYSTORE = "AndroidKeyStore";
    private static final String CIPHER = "AES/GCM/NoPadding";
    private static final int IV_BYTES = 12;
    private static final int TAG_BITS = 128;

    private AtomicFile sessionFile() {
        return new AtomicFile(new File(getContext().getNoBackupFilesDir(), "burnrate-session"));
    }

    private SecretKey sessionKey(boolean generate) throws Exception {
        KeyStore keyStore = KeyStore.getInstance(KEYSTORE);
        keyStore.load(null);
        SecretKey key = (SecretKey) keyStore.getKey(KEY_ALIAS, null);
        if (key != null || !generate) return key;
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE);
        generator.init(new KeyGenParameterSpec.Builder(KEY_ALIAS,
            KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setKeySize(256)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .build());
        return generator.generateKey();
    }

    @PluginMethod
    public synchronized void read(PluginCall call) {
        try {
            byte[] stored = sessionFile().readFully();
            SecretKey key = sessionKey(false);
            if (key == null || stored.length <= IV_BYTES) {
                sessionFile().delete();
                call.resolve(new JSObject());
                return;
            }
            Cipher cipher = Cipher.getInstance(CIPHER);
            cipher.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(TAG_BITS, Arrays.copyOf(stored, IV_BYTES)));
            byte[] value = cipher.doFinal(stored, IV_BYTES, stored.length - IV_BYTES);
            call.resolve(new JSObject().put("token", new String(value, StandardCharsets.UTF_8)));
        } catch (FileNotFoundException missing) {
            call.resolve(new JSObject());
        } catch (Exception error) {
            call.reject("Could not read the secure BurnRate session.");
        }
    }

    @PluginMethod
    public synchronized void write(PluginCall call) {
        String token = call.getString("token");
        if (token == null || !token.matches("brn_[a-f0-9]{64}")) {
            call.reject("Invalid BurnRate session.");
            return;
        }
        AtomicFile file = sessionFile();
        FileOutputStream stream = null;
        try {
            Cipher cipher = Cipher.getInstance(CIPHER);
            cipher.init(Cipher.ENCRYPT_MODE, sessionKey(true));
            byte[] encrypted = cipher.doFinal(token.getBytes(StandardCharsets.UTF_8));
            stream = file.startWrite();
            stream.write(cipher.getIV());
            stream.write(encrypted);
            file.finishWrite(stream);
            call.resolve();
        } catch (Exception error) {
            if (stream != null) file.failWrite(stream);
            call.reject("Could not save the secure BurnRate session.");
        }
    }

    @PluginMethod
    public synchronized void clear(PluginCall call) {
        AtomicFile file = sessionFile();
        file.delete();
        if (file.getBaseFile().exists()) call.reject("Could not clear the secure BurnRate session.");
        else call.resolve();
    }
}
