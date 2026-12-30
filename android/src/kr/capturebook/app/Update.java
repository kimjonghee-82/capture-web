package kr.capturebook.app;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/** 새 앱이 있는지 저장소의 작은 파일로 확인한다. 사용자 정보는 보내지 않는다. */
final class Update {
    static final String CHECK = "https://raw.githubusercontent.com/kimjonghee-82/capture-web/main/release/version.json";
    static final String APK = "https://kimjonghee-82.github.io/capture-web/release/capture-web.apk";

    /** 배포된 versionCode. 파일이 없거나 인터넷이 안 되면 0 */
    static int latest() {
        HttpURLConnection c = null;
        try {
            c = (HttpURLConnection) new URL(CHECK).openConnection();
            c.setConnectTimeout(8000);
            c.setReadTimeout(8000);
            c.setUseCaches(false);
            if (c.getResponseCode() != 200) return 0;
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            try (InputStream in = c.getInputStream()) {
                byte[] b = new byte[1024];
                for (int n; (n = in.read(b)) > 0 && out.size() < 4096; ) out.write(b, 0, n);
            }
            return parse(out.toString("UTF-8"));
        } catch (Exception e) {
            return 0;
        } finally {
            if (c != null) c.disconnect();
        }
    }

    static int parse(String text) {
        try { return Math.max(0, new JSONObject(text).getInt("versionCode")); } catch (Exception e) { return 0; }
    }

    private Update() { }
}
