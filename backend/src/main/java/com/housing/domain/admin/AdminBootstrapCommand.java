/** 관리자 초기화 초기화 작업을 실행합니다. */
package com.housing.domain.admin;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.sql.DriverManager;
import java.util.Locale;
import java.util.regex.Pattern;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;

public final class AdminBootstrapCommand {
    private static final Pattern SPECIAL_CHARACTER = Pattern.compile("[\\p{P}\\p{S}]");

    private AdminBootstrapCommand() {}

    public static void main(String[] args) throws Exception {
        if (args.length != 1 || !args[0].matches("[a-zA-Z0-9_-]{3,40}")) {
            throw new IllegalArgumentException("Provide a 3-40 character administrator ID using letters, digits, '_' or '-'.");
        }
        String loginId = args[0].toLowerCase(Locale.ROOT);
        String password;
        try (var input = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8))) {
            password = input.readLine();
        }
        if (password == null || password.codePointCount(0, password.length()) < 12
                || !SPECIAL_CHARACTER.matcher(password).find() || password.getBytes(StandardCharsets.UTF_8).length > 72) {
            throw new IllegalArgumentException("Use at least 12 characters, including a punctuation mark or symbol, within 72 UTF-8 bytes.");
        }
        String url = requireEnvironment("DB_URL");
        String username = requireEnvironment("DB_USERNAME");
        String databasePassword = requireEnvironment("DB_PASSWORD");

        try (var connection = DriverManager.getConnection(url, username, databasePassword)) {
            connection.setAutoCommit(false);
            try (var lock = connection.createStatement()) {
                lock.execute("LOCK TABLE admin_accounts IN EXCLUSIVE MODE");
            }
            try (var count = connection.createStatement(); var rows = count.executeQuery("SELECT count(*) FROM admin_accounts")) {
                rows.next();
                if (rows.getLong(1) != 0) throw new IllegalStateException("An administrator account already exists.");
            }
            String hash = new BCryptPasswordEncoder(12).encode(password);
            try (var insert = connection.prepareStatement(
                    "INSERT INTO admin_accounts (admin_id, email, password_hash) VALUES (1, ?, ?)")) {
                insert.setString(1, loginId);
                insert.setString(2, hash);
                insert.executeUpdate();
            }
            connection.commit();
            System.out.println("Administrator account created.");
        }
    }

    private static String requireEnvironment(String name) {
        String value = System.getenv(name);
        if (value == null || value.isBlank()) throw new IllegalStateException(name + " is required.");
        return value;
    }
}
