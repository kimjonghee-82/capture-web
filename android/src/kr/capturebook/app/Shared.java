package kr.capturebook.app;

import android.content.ContentResolver;
import android.content.Intent;
import android.net.Uri;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.List;

/** 공유받은 캡처. 메모리에만 두고 파일이나 로그에는 쓰지 않는다. 화면 스레드에서만 쓴다. */
final class Shared {
    static final int MAX = 20;                 // 웹페이지가 한 번에 받는 수
    static final int MAX_BYTES = 120_000_000;  // 모두 합친 크기

    static final class Image {
        final String type; final byte[] data;
        Image(String type, byte[] data) { this.type = type; this.data = data; }
    }

    static final List<Image> images = new ArrayList<>();

    static long bytes() {
        long n = 0;
        for (Image i : images) n += i.data.length;
        return n;
    }

    /** 공유 요청에 든 그림 주소. 다른 앱이 이 앱의 내부 파일을 가리키지 못하게 content 주소만 받는다. */
    @SuppressWarnings("deprecation")
    static List<Uri> uris(Intent intent) {
        List<Object> found = new ArrayList<>();
        try {
            if (Intent.ACTION_SEND.equals(intent.getAction())) found.add(intent.getParcelableExtra(Intent.EXTRA_STREAM));
            else if (Intent.ACTION_SEND_MULTIPLE.equals(intent.getAction())) {
                List<?> many = intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
                if (many != null) found.addAll(many);
            }
        } catch (RuntimeException ignored) { } // 잘못 만든 요청
        List<Uri> out = new ArrayList<>();
        for (Object o : found) if (o instanceof Uri && "content".equals(((Uri) o).getScheme())) out.add((Uri) o);
        return out;
    }

    /** 그림이 아니거나 room 보다 크면 예외를 던진다. */
    static Image read(ContentResolver from, Uri uri, long room) throws IOException {
        String type = from.getType(uri);
        if (type != null && !type.startsWith("image/")) throw new IOException("그림이 아님");
        try (InputStream in = from.openInputStream(uri)) {
            if (in == null) throw new IOException("열 수 없음");
            ByteArrayOutputStream out = new ByteArrayOutputStream(1 << 20);
            byte[] part = new byte[1 << 16];
            for (int n; (n = in.read(part)) > 0; ) {
                if (out.size() + n > room) throw new IOException("너무 큼");
                out.write(part, 0, n);
            }
            if (out.size() == 0) throw new IOException("빈 파일");
            return new Image(type == null ? "image/*" : type, out.toByteArray());
        }
    }

    private Shared() { }
}
